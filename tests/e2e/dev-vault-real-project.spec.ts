/**
 * dev-vault-real-project.spec.ts — 开发仓真实项目复核（手动按需）
 *
 * 只在显式设置 E2E_DEV_VAULT=<路径> 时运行；默认 skip，不污染常规 E2E。
 * 覆盖：真实项目里打开完整写作工作台、左栏拖拽即时生效并持久化、
 * 待确认正文侧抽屉可打开。临时项目在 finally 删除。
 */
import { test, expect } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
    isObsidianE2EEnabled,
    launchObsidian,
    waitForPluginLoaded,
} from './utils/obsidian-app';

const DEV_VAULT = String(process.env.E2E_DEV_VAULT || '').trim();
const RUN = isObsidianE2EEnabled() && DEV_VAULT.length > 0 && fs.existsSync(DEV_VAULT);

test.describe('开发仓真实项目复核', () => {
    // skip-reason: 未启用 Obsidian E2E 或未设置 E2E_DEV_VAULT 时不跑，避免误连用户写作仓
    test.skip(!RUN, '未设置 E2E_DEV_VAULT 或 Obsidian E2E 未启用，跳过开发仓复核');

    test('真实项目：左栏拖拽生效 + 待确认正文侧抽屉', async () => {
        const projectName = `E2E真实复核${Date.now()}`;
        const projectId = `长篇小说/${projectName}`;
        const bodyPath = `${projectId}/03-大纲与章节/正文/第1卷/第1章_正文.md`;
        const session = await launchObsidian({ path: DEV_VAULT });
        try {
            const { page } = session;
            await waitForPluginLoaded(page);

            const created = await page.evaluate(async ({ projectId, bodyPath }) => {
                const app = (window as unknown as { app: any }).app;
                const plugin = app.plugins.plugins['novel-writer-ai'];
                const adapter = app.vault.adapter;
                await adapter.mkdir('长篇小说').catch(() => undefined);
                await adapter.mkdir(projectId).catch(() => undefined);
                await adapter.write(`${projectId}/.project`, `# ${projectId.split('/').pop()}\n\n## 类型\noriginal\n`);
                await adapter.mkdir(`${projectId}/01-世界架构`).catch(() => undefined);
                await adapter.write(
                    `${projectId}/01-世界架构/世界观总览.md`,
                    '---\n世界名称: E2E 复核\n---\n\n# 世界观\n',
                );
                await adapter.mkdir(`${projectId}/03-大纲与章节/正文/第1卷`).catch(() => undefined);
                await adapter.write(
                    bodyPath,
                    '---\nstatus: pending\nword_count: 0\n---\n\n# 第1章\n\n占位，等待生成。\n',
                );
                await new Promise((resolve) => setTimeout(resolve, 500));
                plugin.openChapterInFullWriter(projectId, bodyPath);
                return { ok: true };
            }, { projectId, bodyPath });
            expect(created.ok).toBe(true);

            const ws = page.locator('.novel-writer-fw-workspace').first();
            await expect(ws).toBeVisible({ timeout: 30_000 });
            await page.setViewportSize({ width: 1600, height: 950 }).catch(() => undefined);
            await page.waitForTimeout(600);

            const navWidth = () => page.evaluate(() => {
                const nav = document.querySelector<HTMLElement>('.novel-writer-fw-step-nav');
                return Math.round(nav?.getBoundingClientRect().width ?? 0);
            });
            const before = await navWidth();

            const box = await ws.locator('.nw-fw-resizer-left').first().boundingBox();
            expect(box).not.toBeNull();
            if (!box) return;
            await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
            await page.mouse.down();
            await page.mouse.move(box.x + box.width / 2 + 50, box.y + box.height / 2, { steps: 6 });
            await page.mouse.up();
            await page.waitForTimeout(400);

            const after = await navWidth();
            const persisted = await page.evaluate(() => {
                const app = (window as unknown as { app: any }).app;
                return app.plugins.plugins['novel-writer-ai']?.settings?.panelSizes?.fwStepNav ?? null;
            });
            console.log('DEV_REAL_DRAG ' + JSON.stringify({ before, after, persisted }));
            expect(after).toBeGreaterThan(before + 20);
            expect(persisted).toBe(after);

            // 待确认正文侧抽屉：真实项目里可打开且标题本地化
            await page.evaluate(async () => {
                const app = (window as unknown as { app: any }).app;
                await app.plugins.plugins['novel-writer-ai'].registry.execute('novel-writer-pending-bodies');
            });
            const findPendingPage = async () => {
                for (const candidate of page.context().pages()) {
                    if (await candidate.locator('.nw-pending-bodies').count() > 0) return candidate;
                }
                return null;
            };
            let pendingPage = null;
            for (let i = 0; i < 40 && !pendingPage; i += 1) {
                pendingPage = await findPendingPage();
                if (!pendingPage) await page.waitForTimeout(250);
            }
            expect(pendingPage).not.toBeNull();
            await expect(pendingPage!.locator('.nw-pending-bodies')).toBeVisible();
            await pendingPage!.screenshot({ path: 'docs/audits/dev-vault-real-project-check.png' });
        } finally {
            await session.close().catch(() => undefined);
            // 清理临时项目（仅删本次唯一命名的目录）
            const dir = path.join(DEV_VAULT, projectId);
            if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});
