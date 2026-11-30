/**
 * dev-vault-placeholder-check.spec.ts — 开发仓空章一键复核（临时 mock AI）
 *
 * 只在 E2E_DEV_VAULT_MOCK=<开发仓路径> 时运行；默认 skip。
 * 流程：备份 data.json → 指向本地 mock AI → 临时项目 + 占位正文 →
 * 一键跑章节 → 断言正文被替换且无 .pending → 还原设置、删除项目。
 */
import { test, expect } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
    isObsidianE2EEnabled,
    launchObsidian,
    waitForPluginLoaded,
} from './utils/obsidian-app';
import { startMockAIServer, writeMockPluginData } from './utils/mock-ai';
import {
    createLongProjectViaUi,
    openChapterInFullWriter,
    runChapterFromWorkbench,
    seedChapter,
    seedCharacterViaVault,
} from './utils/e2e-workflow';

const DEV_VAULT = String(process.env.E2E_DEV_VAULT_MOCK || '').trim();
const RUN = isObsidianE2EEnabled() && DEV_VAULT.length > 0 && fs.existsSync(DEV_VAULT);

test.describe('开发仓空章一键复核（mock AI）', () => {
    test.skip(!RUN, '未设置 E2E_DEV_VAULT_MOCK 或 Obsidian E2E 未启用，跳过开发仓复核');

    test('占位空章一键完成：正文直接写入、不留在 .pending', async () => {
        const projectName = `E2E空章复核${Date.now()}`;
        const dataPath = path.join(DEV_VAULT, '.obsidian', 'plugins', 'novel-writer-ai', 'data.json');
        const original = fs.existsSync(dataPath) ? fs.readFileSync(dataPath, 'utf8') : null;
        const server = await startMockAIServer();
        let session: Awaited<ReturnType<typeof launchObsidian>> | null = null;
        try {
            writeMockPluginData({ path: DEV_VAULT }, server.endpoint, {
                firstRunComplete: true,
                stepGateMode: 'off',
                bodyConfirmMode: 'overwrite',
            });
            session = await launchObsidian({ path: DEV_VAULT });
            const { page } = session;
            await waitForPluginLoaded(page);

            const projectId = await createLongProjectViaUi(page, projectName);
            await seedCharacterViaVault(page, projectId);
            await seedChapter(page, { path: DEV_VAULT }, projectId, 1, '空章', '占位，等待生成。', { status: 'pending' });
            const bodyRel = `${projectId}/03-大纲与章节/正文/第1卷/第1章_正文.md`;
            await openChapterInFullWriter(page, projectId, bodyRel, '第1章');

            const completed = await runChapterFromWorkbench(page, 'step');
            expect(completed.length).toBeGreaterThan(0);

            const body = fs.readFileSync(path.join(DEV_VAULT, bodyRel), 'utf8');
            expect(body.length).toBeGreaterThan(50);
            expect(body).not.toContain('占位，等待生成。');
            const pendingDir = path.join(DEV_VAULT, projectId, '03-大纲与章节', '正文', '第1卷', '.pending');
            expect(fs.existsSync(pendingDir)).toBe(false);
        } finally {
            await session?.close().catch(() => undefined);
            await server.stop().catch(() => undefined);
            if (original === null) fs.rmSync(dataPath, { force: true });
            else fs.writeFileSync(dataPath, original, 'utf8');
            // 项目可能落在任一模式根；Obsidian 刚关闭时文件句柄可能仍占用，重试删除
            for (const root of ['长篇小说', '短篇小说', '剧本']) {
                const dir = path.join(DEV_VAULT, root, projectName);
                if (!fs.existsSync(dir)) continue;
                try {
                    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
                } catch { /* 留给人工清理；开发仓允许残留 */ }
            }
        }
    });

    test('短正文低于目标字数：停在正文步骤、不标记完成、不结算', async () => {
        const projectName = `E2E字数门禁${Date.now()}`;
        const dataPath = path.join(DEV_VAULT, '.obsidian', 'plugins', 'novel-writer-ai', 'data.json');
        const original = fs.existsSync(dataPath) ? fs.readFileSync(dataPath, 'utf8') : null;
        // mock 正文约 2460 字：高于旧硬下限 2100，但低于 5000 × 0.7 = 3500
        const server = await startMockAIServer({ bodyMode: 'short' });
        let session: Awaited<ReturnType<typeof launchObsidian>> | null = null;
        try {
            writeMockPluginData({ path: DEV_VAULT }, server.endpoint, {
                firstRunComplete: true,
                stepGateMode: 'off',
                bodyConfirmMode: 'overwrite',
            });
            session = await launchObsidian({ path: DEV_VAULT });
            const { page } = session;
            await waitForPluginLoaded(page);

            // 目标 5000 字：完成下限 3500，专门卡旧实现「2100 字就算完成」的口径
            await page.evaluate(async () => {
                const app = (window as unknown as { app: any }).app;
                const plugin = app.plugins.plugins['novel-writer-ai'];
                plugin.settings.defaultWordCount = 5000;
                await plugin.saveSettings();
            });

            const projectId = await createLongProjectViaUi(page, projectName);
            await seedCharacterViaVault(page, projectId);
            await seedChapter(page, { path: DEV_VAULT }, projectId, 1, '短章', '占位，等待生成。', { status: 'pending' });
            const bodyRel = `${projectId}/03-大纲与章节/正文/第1卷/第1章_正文.md`;
            await openChapterInFullWriter(page, projectId, bodyRel, '第1章');

            const result = await page.evaluate(async () => {
                const app = (window as unknown as {
                    app?: { workspace?: { getLeavesOfType?: (type: string) => Array<{ view?: unknown }> } };
                }).app;
                const leaf = app?.workspace?.getLeavesOfType?.('novel-writer-full-writer')?.[0];
                const view = leaf?.view as {
                    runChapterOneClick?: (m: string) => Promise<void>;
                    stepCompleted?: Set<string>;
                    executionStore?: {
                        getFailures?: () => Array<{ message?: string }>;
                        getEvents?: () => Array<{ message?: string }>;
                    };
                } | undefined;
                if (!view?.runChapterOneClick) throw new Error('未找到完整写作工作台视图');
                await view.runChapterOneClick('step');
                return {
                    completed: Array.from(view.stepCompleted || []),
                    failures: (view.executionStore?.getFailures?.() || []).map(item => item.message || ''),
                };
            });

            expect(result.failures.join(' ')).toMatch(/字数|未产出完整内容/);
            expect(result.completed).not.toContain('bodyGeneration');

            const body = fs.readFileSync(path.join(DEV_VAULT, bodyRel), 'utf8');
            expect(body.length).toBeGreaterThan(2100);
            expect(body.length).toBeLessThan(3500);
            expect(body).not.toContain('status: settled');
            const settlementTable = path.join(
                DEV_VAULT, projectId, '03-大纲与章节', '步骤结果', '第1卷', '第1章', '第1章_结算表.md',
            );
            expect(fs.existsSync(settlementTable)).toBe(false);
        } finally {
            await session?.close().catch(() => undefined);
            await server.stop().catch(() => undefined);
            if (original === null) fs.rmSync(dataPath, { force: true });
            else fs.writeFileSync(dataPath, original, 'utf8');
            for (const root of ['长篇小说', '短篇小说', '剧本']) {
                const dir = path.join(DEV_VAULT, root, projectName);
                if (!fs.existsSync(dir)) continue;
                try {
                    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
                } catch { /* 留给人工清理；开发仓允许残留 */ }
            }
        }
    });

    test('故事结构/一句话故事进入全书规划提示词（mock AI）', async () => {
        const projectName = `E2E规划${Date.now()}`;
        const dataPath = path.join(DEV_VAULT, '.obsidian', 'plugins', 'novel-writer-ai', 'data.json');
        const original = fs.existsSync(dataPath) ? fs.readFileSync(dataPath, 'utf8') : null;
        const server = await startMockAIServer();
        let session: Awaited<ReturnType<typeof launchObsidian>> | null = null;
        try {
            writeMockPluginData({ path: DEV_VAULT }, server.endpoint, {
                firstRunComplete: true,
                stepGateMode: 'off',
            });
            session = await launchObsidian({ path: DEV_VAULT });
            const { page } = session;
            await waitForPluginLoaded(page);

            const projectId = await createLongProjectViaUi(page, projectName);
            await page.evaluate(async ({ projectId }) => {
                const app = (window as unknown as { app: any }).app;
                const adapter = app.vault.adapter;
                // 直接覆盖 .project：避免 createLongProjectViaUi 已写入的故事结构区块抢先命中解析
                await adapter.write(`${projectId}/.project`, [
                    `# ${projectId.split('/').pop()}`,
                    '',
                    '## 类型',
                    'original',
                    '',
                    '## 故事结构',
                    'three_act',
                    '',
                    '## 故事创作设置',
                    '- 结构: 三幕式',
                    '- 一句话故事: 雨夜复仇',
                    '',
                ].join('\n'));
                await adapter.write(
                    `${projectId}/01-世界架构/世界观总览.md`,
                    '---\n世界名称: E2E 规划\n---\n\n# 世界观\n\n灵气复苏的都市，主角在雨夜觉醒。\n',
                );
                await app.plugins.plugins['novel-writer-ai'].registry.execute('novel-writer-plan-book');
            }, { projectId });

            const findPlanPage = async () => {
                for (const candidate of page.context().pages()) {
                    if (await candidate.locator('.novel-writer-plan-section').count().catch(() => 0) > 0) {
                        return candidate;
                    }
                }
                return null;
            };
            let planPage = null;
            for (let i = 0; i < 40 && !planPage; i += 1) {
                planPage = await findPlanPage();
                if (!planPage) await page.waitForTimeout(250);
            }
            expect(planPage).not.toBeNull();

            await planPage!.locator('select').first().selectOption(projectId);
            const inputs = planPage!.locator('input.novel-writer-input');
            await inputs.nth(0).fill('20000');
            await inputs.nth(1).fill('1');
            await inputs.nth(2).fill('1000');
            await planPage!.locator('button', { hasText: '生成全书规划' }).first().click();

            await expect.poll(async () => {
                const prompts = await server.prompts();
                return prompts.filter(record => (
                    record.user.includes('三幕式') && record.user.includes('雨夜复仇')
                )).length;
            }, { timeout: 60_000 }).toBeGreaterThan(0);
        } finally {
            await session?.close().catch(() => undefined);
            await server.stop().catch(() => undefined);
            if (original === null) fs.rmSync(dataPath, { force: true });
            else fs.writeFileSync(dataPath, original, 'utf8');
            for (const root of ['长篇小说', '短篇小说', '剧本']) {
                const dir = path.join(DEV_VAULT, root, projectName);
                if (!fs.existsSync(dir)) continue;
                try {
                    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
                } catch { /* 留给人工清理；开发仓允许残留 */ }
            }
        }
    });
});
