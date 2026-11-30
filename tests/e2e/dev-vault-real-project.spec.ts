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

    test.beforeAll(() => {
        // 开发 vault 是「真实目录 + 产物同步」，不同步就会测到旧 main.js（假绿/假红都出现过）
        const repoMain = path.resolve(__dirname, '..', '..', 'main.js');
        const devMain = path.join(DEV_VAULT, '.obsidian', 'plugins', 'novel-writer-ai', 'main.js');
        if (fs.existsSync(repoMain) && fs.existsSync(devMain)
            && fs.statSync(devMain).mtimeMs < fs.statSync(repoMain).mtimeMs) {
            throw new Error(`开发 vault 产物落后于仓内 main.js，请先运行：node scripts/dev-vault.mjs sync --vault=${DEV_VAULT}`);
        }
    });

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
            // 开发 vault 会保留上次宽度：靠近上限时向左拖，避免一直顶着 clamp 上限测不出变化
            const delta = before > 350 ? -50 : 50;
            await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
            await page.mouse.down();
            await page.mouse.move(box.x + box.width / 2 + delta, box.y + box.height / 2, { steps: 6 });
            await page.mouse.up();
            await page.waitForTimeout(400);

            const after = await navWidth();
            const persisted = await page.evaluate(() => {
                const app = (window as unknown as { app: any }).app;
                return app.plugins.plugins['novel-writer-ai']?.settings?.panelSizes?.fwStepNav ?? null;
            });
            console.log('DEV_REAL_DRAG ' + JSON.stringify({ before, after, persisted, delta }));
            expect(Math.abs(after - before)).toBeGreaterThan(20);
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

    test('三个一级命令在真实工作台打开对应弹窗', async () => {
        const projectName = `E2E命令入口${Date.now()}`;
        const projectId = `长篇小说/${projectName}`;
        const bodyPath = `${projectId}/03-大纲与章节/正文/第1卷/第1章_正文.md`;
        const stepDir = `${projectId}/03-大纲与章节/步骤结果/第1卷/第1章`;
        const session = await launchObsidian({ path: DEV_VAULT });
        try {
            const { page } = session;
            await waitForPluginLoaded(page);

            await page.evaluate(async ({ projectId, bodyPath, stepDir }) => {
                const app = (window as unknown as { app: any }).app;
                const plugin = app.plugins.plugins['novel-writer-ai'];
                const adapter = app.vault.adapter;
                const name = projectId.split('/').pop();
                await adapter.mkdir('长篇小说').catch(() => undefined);
                await adapter.mkdir(projectId).catch(() => undefined);
                await adapter.write(`${projectId}/.project`, `# ${name}\n\n## 类型\noriginal\n`);
                await adapter.mkdir(`${projectId}/01-世界架构`).catch(() => undefined);
                await adapter.write(
                    `${projectId}/01-世界架构/世界观总览.md`,
                    '---\n世界名称: E2E 命令入口\n---\n\n# 世界观\n',
                );
                await adapter.mkdir(`${projectId}/03-大纲与章节/正文/第1卷`).catch(() => undefined);
                await adapter.write(
                    bodyPath,
                    '---\nstatus: pending\nword_count: 0\n---\n\n# 第1章\n\n占位，等待生成。\n',
                );
                await adapter.mkdir(stepDir).catch(() => undefined);
                await adapter.write(
                    `${stepDir}/第1章_Scene展开.md`,
                    '## 场景1：雨夜初遇\nobjective: 找到失落的信物\nemotion_arc: 警惕(3) → 动摇(5)\nconflict: 争夺玉佩\nsensory_hook: 铁锈味的雨\nbody_reaction: 指尖发凉\nsubtext: 嘴上质问，心里已信了三分\ncliffhanger: 追兵围了上来\n',
                );
                await adapter.write(
                    `${stepDir}/第1章_大纲摘要.md`,
                    '# 第1章 雨夜\n\n主角在雨夜遭遇追兵，争夺玉佩。\n',
                );
                await new Promise((resolve) => setTimeout(resolve, 800));
                plugin.openChapterInFullWriter(projectId, bodyPath);
            }, { projectId, bodyPath, stepDir });

            // 等工作台上下文真正绑定到临时项目，否则模式守卫/项目解析会拿不到项目
            await page.waitForFunction(() => {
                const plugin = (window as unknown as { app: any }).app.plugins.plugins['novel-writer-ai'];
                return !!plugin?.getWorkbenchContext?.()?.project;
            }, undefined, { timeout: 30_000 });
            // 开发仓可能残留「示例项目」上下文；这里显式绑定本次临时项目，保证命令解析确定
            await page.evaluate(({ projectId, stepDir }) => {
                const plugin = (window as unknown as { app: any }).app.plugins.plugins['novel-writer-ai'];
                plugin._workbenchContext = {
                    project: projectId,
                    volume: '第1卷',
                    chapterName: '第1章',
                    chapterNum: 1,
                    chapDir: stepDir,
                };
            }, { projectId, stepDir });

            const runCommand = async (commandId: string) => {
                await page.evaluate(async (id) => {
                    const plugin = (window as unknown as { app: any }).app.plugins.plugins['novel-writer-ai'];
                    await plugin.registry.execute(id);
                }, commandId);
            };
            const closeTopModal = async (target = page) => {
                await target.evaluate(() => {
                    const buttons = document.querySelectorAll<HTMLElement>('.modal-container .modal-close-button');
                    buttons[buttons.length - 1]?.click();
                });
                await target.waitForTimeout(400);
            };
            // Obsidian 1.8 的 Modal 会挂在「当前活动窗口」；工作台可能在独立窗口，
            // 因此在所有 page 里找目标元素（与待确认正文用例同一口径）。
            const findPageWith = async (selector: string, timeout = 20_000) => {
                const deadline = Date.now() + timeout;
                while (Date.now() < deadline) {
                    for (const candidate of page.context().pages()) {
                        if (await candidate.locator(selector).count() > 0) return candidate;
                    }
                    await page.waitForTimeout(250);
                }
                return null;
            };

            await runCommand('novel-writer-story-structure');
            const storyPage = await findPageWith('.nw-story-settings-modal');
            expect(storyPage).not.toBeNull();
            await expect(storyPage!.locator('.nw-story-settings-modal')).toBeVisible();
            await closeTopModal(storyPage!);

            await runCommand('novel-writer-chapter-outline-tree');
            const outlinePage = await findPageWith('.nw-outline-tree-modal');
            expect(outlinePage).not.toBeNull();
            await expect(outlinePage!.locator('.nw-outline-tree-modal')).toBeVisible();
            await closeTopModal(outlinePage!);

            await runCommand('novel-writer-memory-manager');
            const memoryPage = await findPageWith('.novel-writer-memory-modal');
            expect(memoryPage).not.toBeNull();
            await expect(memoryPage!.locator('.novel-writer-memory-modal')).toBeVisible();
            await closeTopModal(memoryPage!);

            await runCommand('novel-writer-scene-confirm');
            const scenePage = await findPageWith('.modal-container');
            expect(scenePage).not.toBeNull();
            const sceneModal = scenePage!.locator('.modal-container').filter({ hasText: '场景确认式生成' }).first();
            await expect(sceneModal).toBeVisible({ timeout: 30_000 });
            await scenePage!.screenshot({ path: 'docs/audits/dev-vault-command-entrances.png' });
            await closeTopModal(scenePage!);

            // 章节行右键菜单：打开「全部章节」→ 右键第1章 → 从本章续写（预填项目/第2章）
            await runCommand('novel-writer-full-writer');
            const selectorPage = await findPageWith('.nw-qt-action');
            expect(selectorPage).not.toBeNull();
            const projectCard = selectorPage!.locator(`[data-project="${projectId}"]`);
            await expect(projectCard).toBeVisible({ timeout: 10_000 });
            await projectCard.click();
            await expect(
                selectorPage!.locator('.nw-qt-project-name').filter({ hasText: projectName }),
            ).toBeVisible({ timeout: 10_000 });
            const allChapters = selectorPage!.locator('.nw-qt-action').filter({ hasText: '全部章节' }).first();
            await expect(allChapters).toBeVisible();
            await allChapters.click();

            const pickerPage = await findPageWith('.novel-writer-chapter-select-btn');
            expect(pickerPage).not.toBeNull();
            const firstRow = pickerPage!.locator('.novel-writer-chapter-select-btn').filter({ hasText: '第1章' }).first();
            await expect(firstRow).toBeVisible();
            await firstRow.click({ button: 'right' });

            const continueItem = pickerPage!.locator('.menu-item').filter({ hasText: '从本章续写' }).first();
            await expect(continueItem).toBeVisible({ timeout: 10_000 });
            await continueItem.click();

            const continuePage = await (async () => {
                const deadline = Date.now() + 20_000;
                while (Date.now() < deadline) {
                    for (const candidate of page.context().pages()) {
                        if (await candidate.locator('.modal-container').filter({ hasText: '续写规划' }).count() > 0) {
                            return candidate;
                        }
                    }
                    await page.waitForTimeout(250);
                }
                return null;
            })();
            expect(continuePage).not.toBeNull();
            await continuePage!.waitForFunction(
                (expected) => (document.querySelector('.novel-writer-select') as HTMLSelectElement | null)?.value === expected,
                projectId,
                { timeout: 15_000 },
            );
            const prefill = await continuePage!.evaluate(() => {
                const select = document.querySelector('.novel-writer-select') as HTMLSelectElement | null;
                const input = document.querySelector('input.novel-writer-input') as HTMLInputElement | null;
                return { project: select?.value || '', start: input?.value || '' };
            });
            expect(prefill).toEqual({ project: projectId, start: '2' });
            await closeTopModal(continuePage!);
        } finally {
            await session.close().catch(() => undefined);
            const dir = path.join(DEV_VAULT, projectId);
            if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test('设置页 6 域 20 页签逐个点击巡检', async () => {
        const session = await launchObsidian({ path: DEV_VAULT });
        const pageErrors: string[] = [];
        try {
            const { page } = session;
            page.on('pageerror', (error) => pageErrors.push(error.message));
            await waitForPluginLoaded(page);

            await page.evaluate(async () => {
                const app = (window as unknown as { app: any }).app;
                const plugin = app.plugins.plugins['novel-writer-ai'];
                // 高级页签默认折叠；巡检要覆盖全部 20 个，先打开高级
                if (plugin.settings.settingsUiShowAdvanced !== true) {
                    plugin.settings.settingsUiShowAdvanced = true;
                    await plugin.saveSettings();
                }
                app.setting.open();
                app.setting.openTabById('novel-writer-ai');
            });

            // Obsidian 设置可能开在独立窗口；在所有 page 里找设置外壳
            let settingsPage = null;
            const deadline = Date.now() + 20_000;
            while (Date.now() < deadline && !settingsPage) {
                for (const candidate of page.context().pages()) {
                    if (await candidate.locator('.nw-settings-tabbar').count() > 0) {
                        settingsPage = candidate;
                        break;
                    }
                }
                if (!settingsPage) await page.waitForTimeout(250);
            }
            expect(settingsPage, `设置外壳未出现；pages=${page.context().pages().length}`).not.toBeNull();
            const settings = settingsPage!;

            const visited: string[] = [];
            for (const group of ['connect', 'writing', 'rules', 'knowledge', 'ui', 'ops']) {
                const groupEl = settings.locator(`.nw-settings-group[data-group-id="${group}"]`);
                await expect(groupEl).toBeVisible();
                await groupEl.click();
                await settings.waitForTimeout(150);
                const tabIds = await settings.$$eval(
                    '.nw-settings-tabbar [data-tab-id]',
                    els => els.map(el => el.getAttribute('data-tab-id') || '').filter(Boolean),
                );
                for (const tabId of tabIds) {
                    await settings.click(`.nw-settings-tab[data-tab-id="${tabId}"]`);
                    // 异步分区（知识库/指纹/拆解/伏笔）允许加载，但最终必须有内容
                    await settings.waitForFunction(() => {
                        const content = document.querySelector('.nw-settings-tab-content');
                        return !!content && (content.textContent || '').trim().length > 10;
                    }, undefined, { timeout: 20_000 });
                    const active = await settings.evaluate(() => (
                        document.querySelector('.nw-settings-tab.active')?.getAttribute('data-tab-id') || ''
                    ));
                    expect(active).toBe(tabId);
                    visited.push(tabId);
                }
            }

            expect(new Set(visited).size).toBe(20);
            expect(visited).toContain('setup');
            expect(visited).toContain('about');
            // 渲染期未捕获异常（只筛插件自身堆栈，避免把 Obsidian 无关噪音算进来）
            expect(pageErrors.filter(message => /novel-writer/i.test(message))).toEqual([]);
            await settings.screenshot({ path: 'docs/audits/dev-vault-settings-sweep.png' });
            // 设置可能开在独立窗口（该页面没有 window.app），用 Esc 关闭
            await settings.keyboard.press('Escape').catch(() => undefined);
        } finally {
            await session.close().catch(() => undefined);
        }
    });

    test('关键设置项交互：模型开关/字数门禁/识别层', async () => {
        const session = await launchObsidian({ path: DEV_VAULT });
        const { page } = session;
        const pageErrors: string[] = [];
        let snapshot: {
            providerId: string;
            disabledModels: string[];
            providerKeys: Record<string, string>;
            apiKey: string;
            defaultWordCount: number;
            wordMinRatio: number;
            layers: string[];
            vectorLayer: unknown;
            llmLayer: unknown;
            theme: string;
            themeColors: unknown;
            deconstructionEngine: unknown;
        } | null = null;
        try {
            page.on('pageerror', (error) => pageErrors.push(error.message));
            await waitForPluginLoaded(page);

            const readSettings = () => page.evaluate(() => {
                const plugin = (window as unknown as { app: any }).app.plugins.plugins['novel-writer-ai'];
                const providerId = plugin.getCurrentProviderId();
                const provider = (plugin.settings.customProviders || []).find((p: { id: string }) => p.id === providerId);
                return {
                    providerId,
                    disabledModels: [...(provider?.disabledModels || [])],
                    providerKeys: JSON.parse(JSON.stringify(plugin.settings.providerKeys || {})),
                    apiKey: plugin.settings.apiKey || '',
                    defaultWordCount: plugin.settings.defaultWordCount,
                    wordMinRatio: plugin.settings.wordMinRatio,
                    layers: [...(plugin.settings.characterRecognitionLayers || [])],
                    vectorLayer: JSON.parse(JSON.stringify(plugin.settings.vectorLayer || {})),
                    llmLayer: JSON.parse(JSON.stringify(plugin.settings.llmLayer || {})),
                    theme: plugin.settings.theme || 'auto',
                    themeColors: JSON.parse(JSON.stringify(plugin.settings.themeColors || {})),
                    deconstructionEngine: JSON.parse(JSON.stringify(plugin.settings.deconstructionEngine || {})),
                };
            });
            const snapshotRead = await readSettings();
            snapshot = snapshotRead;

            const findSettingsPage = async () => {
                const deadline = Date.now() + 20_000;
                while (Date.now() < deadline) {
                    for (const candidate of page.context().pages()) {
                        if (await candidate.locator('.nw-settings-tabbar').count() > 0) return candidate;
                    }
                    await page.waitForTimeout(250);
                }
                return null;
            };
            const openTab = async (tabId: string) => {
                await page.evaluate((id) => {
                    const plugin = (window as unknown as { app: any }).app.plugins.plugins['novel-writer-ai'];
                    plugin.openSettingsTab(id);
                }, tabId);
                const settingsPage = await findSettingsPage();
                expect(settingsPage).not.toBeNull();
                settingsPage!.on('pageerror', (error) => pageErrors.push('settings:' + error.message));
                await settingsPage!.waitForSelector(
                    `.nw-settings-tab[data-tab-id="${tabId}"].active`,
                    { timeout: 15_000 },
                );
                return settingsPage!;
            };
            const findModalPage = async (text: string) => {
                const deadline = Date.now() + 20_000;
                while (Date.now() < deadline) {
                    for (const candidate of page.context().pages()) {
                        if (await candidate.locator('.modal-container').filter({ hasText: text }).count() > 0) {
                            return candidate;
                        }
                    }
                    await page.waitForTimeout(250);
                }
                return null;
            };

            // 1) API：关闭/恢复一个非默认模型的勾选
            const api = await openTab('api');
            await api.waitForSelector('.nw-api-model-row', { timeout: 15_000 });
            const modelRows = api.locator('.nw-api-model-row');
            if (await modelRows.count() >= 2) {
                const row = modelRows.nth(1);
                const modelId = (await row.locator('.nw-api-model-id').first().textContent() || '').trim();
                expect(modelId.length).toBeGreaterThan(0);
                const checkbox = row.locator('input[type=checkbox]').first();
                const wasDisabled = await page.evaluate((id) => {
                    const plugin = (window as unknown as { app: any }).app.plugins.plugins['novel-writer-ai'];
                    return (plugin.settings.customProviders || []).some(
                        (p: { disabledModels?: string[] }) => (p.disabledModels || []).includes(id),
                    );
                }, modelId);
                await checkbox.click();
                await page.waitForFunction(({ id, expected }) => {
                    const plugin = (window as unknown as { app: any }).app.plugins.plugins['novel-writer-ai'];
                    const disabled = (plugin.settings.customProviders || []).some(
                        (p: { disabledModels?: string[] }) => (p.disabledModels || []).includes(id),
                    );
                    return disabled === expected;
                }, { id: modelId, expected: !wasDisabled }, { timeout: 10_000 });
                await checkbox.click();
                await page.waitForFunction(({ id, expected }) => {
                    const plugin = (window as unknown as { app: any }).app.plugins.plugins['novel-writer-ai'];
                    const disabled = (plugin.settings.customProviders || []).some(
                        (p: { disabledModels?: string[] }) => (p.disabledModels || []).includes(id),
                    );
                    return disabled === expected;
                }, { id: modelId, expected: wasDisabled }, { timeout: 10_000 });
            }
            // API Key：密码掩码切换 + 修改后可恢复
            const keyRow = api.locator('.nw-api-key-row').first();
            const keyInput = keyRow.locator('input').first();
            // 掩码：默认必须是 password（不回填明文）
            await expect(keyInput).toHaveAttribute('type', 'password');

            const restoreKeyBtn = keyRow.locator('.nw-api-restore-btn').first();
            await expect(restoreKeyBtn).toBeDisabled();
            await keyInput.fill('e2e-temp-key');
            await keyInput.press('Tab');
            await expect(restoreKeyBtn).toBeEnabled({ timeout: 5_000 });
            await restoreKeyBtn.click();
            await page.waitForFunction(({ id, expected }) => {
                const plugin = (window as unknown as { app: any }).app.plugins.plugins['novel-writer-ai'];
                return (plugin.settings.providerKeys?.[id] || '') === expected;
            }, {
                id: snapshot!.providerId,
                expected: snapshot!.providerKeys[snapshot!.providerId] || '',
            }, { timeout: 10_000 });

            // 2) writing：目标 3200 × 最低比例 0.8 → 门禁提示 2560
            // 后续都在同一个设置窗口内切组/切页签，避免重复 openSettingsTab 产生多个设置窗口
            await api.click('.nw-settings-group[data-group-id="writing"]');
            await api.click('.nw-settings-tab[data-tab-id="writing"]');
            await api.waitForSelector('.nw-settings-tab[data-tab-id="writing"].active', { timeout: 10_000 });
            const writing = api;
            const defaultInput = writing.locator('.setting-item')
                .filter({ hasText: '默认字数' }).first().locator('input[type=text]').first();
            await defaultInput.fill('3200');
            await defaultInput.press('Tab');
            const ratioInput = writing.locator('.setting-item')
                .filter({ hasText: '步骤最低字数比例' }).first().locator('input[type=text]').first();
            await ratioInput.fill('0.8');
            await ratioInput.press('Tab');
            await expect(writing.locator('.nw-warning-text').first()).toContainText('2560');
            await expect(writing.locator('.nw-warning-text').first()).toContainText('3200');

            // 3) recognition：关闭/开启向量层，状态从设置窗口的 opener（主窗口）读取
            await api.click('.nw-settings-group[data-group-id="rules"]');
            await api.click('.nw-settings-tab[data-tab-id="recognition"]');
            await api.waitForSelector('.nw-settings-tab[data-tab-id="recognition"].active', { timeout: 10_000 });
            const recognition = api;
            const readLayersFromPopout = () => recognition.evaluate(() => {
                const app = (window as unknown as { opener?: { app?: any } }).opener?.app;
                const plugin = app?.plugins?.plugins?.['novel-writer-ai'];
                return [...(plugin?.settings?.characterRecognitionLayers || [])] as string[];
            });

            const vectorToggle = recognition.locator('.setting-item')
                .filter({ hasText: '向量层' }).first().locator('input[type=checkbox]').first();
            const beforeLayers = await readLayersFromPopout();
            await vectorToggle.click();
            await recognition.waitForFunction((hadVector) => {
                const app = (window as unknown as { opener?: { app?: any } }).opener?.app;
                const plugin = app?.plugins?.plugins?.['novel-writer-ai'];
                return (plugin?.settings?.characterRecognitionLayers || []).includes('vector') !== hadVector;
            }, beforeLayers.includes('vector'), { timeout: 10_000 });
            expect((await readLayersFromPopout()).includes('vector')).toBe(!beforeLayers.includes('vector'));

            // 再点一次还原，验证开关是双向可用的
            await recognition.locator('.setting-item')
                .filter({ hasText: '向量层' }).first().locator('input[type=checkbox]').first().click();
            await recognition.waitForFunction((hadVector) => {
                const app = (window as unknown as { opener?: { app?: any } }).opener?.app;
                const plugin = app?.plugins?.plugins?.['novel-writer-ai'];
                return (plugin?.settings?.characterRecognitionLayers || []).includes('vector') === hadVector;
            }, beforeLayers.includes('vector'), { timeout: 10_000 });

            // 4) 向量层参数：改阈值 → 点「恢复默认参数」→ 参数回到默认
            if (!(await readLayersFromPopout()).includes('vector')) {
                await recognition.locator('.setting-item')
                    .filter({ hasText: '向量层' }).first().locator('input[type=checkbox]').first().click();
                await recognition.waitForFunction(() => {
                    const app = (window as unknown as { opener?: { app?: any } }).opener?.app;
                    const plugin = app?.plugins?.plugins?.['novel-writer-ai'];
                    return (plugin?.settings?.characterRecognitionLayers || []).includes('vector');
                }, undefined, { timeout: 10_000 });
            }
            const mergeSlider = recognition.locator('.setting-item')
                .filter({ hasText: '合并相似度阈值' }).first().locator('input[type=range]').first();
            await mergeSlider.evaluate((el: HTMLInputElement) => {
                el.value = '0.6';
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
            });
            await recognition.waitForFunction(() => {
                const app = (window as unknown as { opener?: { app?: any } }).opener?.app;
                const plugin = app?.plugins?.plugins?.['novel-writer-ai'];
                return plugin?.settings?.vectorLayer?.mergeSimilarityThreshold === 0.6;
            }, undefined, { timeout: 10_000 });

            await recognition.locator('.setting-item')
                .filter({ hasText: '恢复默认参数' }).first()
                .locator('button').first().click();
            await recognition.waitForFunction(() => {
                const app = (window as unknown as { opener?: { app?: any } }).opener?.app;
                const plugin = app?.plugins?.plugins?.['novel-writer-ai'];
                return plugin?.settings?.vectorLayer?.mergeSimilarityThreshold === 0.85
                    && plugin?.settings?.vectorLayer?.semanticFilterThreshold === 0.5;
            }, undefined, { timeout: 10_000 });
            const llmToggle = recognition.locator('.setting-item')
                .filter({ hasText: 'LLM 层' }).first().locator('input[type=checkbox]').first();
            if ((await readLayersFromPopout()).includes('llm')) {
                await llmToggle.click();
                await recognition.waitForFunction(() => {
                    const app = (window as unknown as { opener?: { app?: any } }).opener?.app;
                    const plugin = app?.plugins?.plugins?.['novel-writer-ai'];
                    return !(plugin?.settings?.characterRecognitionLayers || []).includes('llm');
                }, undefined, { timeout: 10_000 });
            }

            // 清掉「不再提示」记忆，保证本轮先看到确认弹窗
            await page.evaluate(() => {
                const app = (window as unknown as { app: any }).app;
                app.saveLocalStorage('nw-op-confirm:recognition-enable-llm', null);
            });

            await llmToggle.click();
            const cancelPage = await findModalPage('启用 LLM 层');
            expect(cancelPage).not.toBeNull();
            await cancelPage!.locator('.modal-container')
                .filter({ hasText: '启用 LLM 层' }).first()
                .locator('button').filter({ hasText: '取消' }).first().click();
            await recognition.waitForTimeout(400);
            expect(await readLayersFromPopout()).not.toContain('llm');

            await llmToggle.click();
            const confirmPage = await findModalPage('启用 LLM 层');
            expect(confirmPage).not.toBeNull();
            const confirmDialog = confirmPage!.locator('.modal-container')
                .filter({ hasText: '启用 LLM 层' }).first();
            // 勾选「不再提示」后确认：写入记忆键
            await confirmDialog.locator('input[type=checkbox]').first().check();
            await confirmDialog
                .locator('button').filter({ hasText: '确认开启' }).first().click();
            await recognition.waitForFunction(() => {
                const app = (window as unknown as { opener?: { app?: any } }).opener?.app;
                const plugin = app?.plugins?.plugins?.['novel-writer-ai'];
                return (plugin?.settings?.characterRecognitionLayers || []).includes('llm');
            }, undefined, { timeout: 10_000 });
            expect(await readLayersFromPopout()).toContain('llm');

            // 关闭后再开：已记住「不再提示」，不应再出现确认弹窗
            await llmToggle.click();
            await recognition.waitForFunction(() => {
                const app = (window as unknown as { opener?: { app?: any } }).opener?.app;
                const plugin = app?.plugins?.plugins?.['novel-writer-ai'];
                return !(plugin?.settings?.characterRecognitionLayers || []).includes('llm');
            }, undefined, { timeout: 10_000 });
            await llmToggle.click();
            await recognition.waitForTimeout(800);
            for (const candidate of page.context().pages()) {
                expect(await candidate.locator('.modal-container').filter({ hasText: '启用 LLM 层' }).count()).toBe(0);
            }
            await recognition.waitForFunction(() => {
                const app = (window as unknown as { opener?: { app?: any } }).opener?.app;
                const plugin = app?.plugins?.plugins?.['novel-writer-ai'];
                return (plugin?.settings?.characterRecognitionLayers || []).includes('llm');
            }, undefined, { timeout: 10_000 });

            // 恢复提示按钮：清掉记忆后再次开启应重新弹确认框
            await recognition.locator('.setting-item')
                .filter({ hasText: '恢复「启用 LLM 层」确认提示' }).first()
                .locator('button').first().click();
            await recognition.waitForTimeout(300);
            await llmToggle.click();
            await recognition.waitForFunction(() => {
                const app = (window as unknown as { opener?: { app?: any } }).opener?.app;
                const plugin = app?.plugins?.plugins?.['novel-writer-ai'];
                return !(plugin?.settings?.characterRecognitionLayers || []).includes('llm');
            }, undefined, { timeout: 10_000 });
            await llmToggle.click();
            const restoredPromptPage = await findModalPage('启用 LLM 层');
            expect(restoredPromptPage).not.toBeNull();
            await restoredPromptPage!.locator('.modal-container')
                .filter({ hasText: '启用 LLM 层' }).first()
                .locator('button').filter({ hasText: '取消' }).first().click();
            await recognition.waitForTimeout(300);
            expect(await readLayersFromPopout()).not.toContain('llm');

            // 5) 外观：改强调色 → settings 持久化 + CSS 变量注入主窗口
            await api.click('.nw-settings-group[data-group-id="ui"]');
            await api.click('.nw-settings-tab[data-tab-id="appearance"]');
            await api.waitForSelector('.nw-settings-tab[data-tab-id="appearance"].active', { timeout: 10_000 });
            const accentInput = api.locator('.setting-item')
                .filter({ hasText: '强调色' }).first().locator('input[type=color]').first();
            await accentInput.evaluate((el: HTMLInputElement) => {
                el.value = '#112233';
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
            });
            await api.waitForFunction(() => {
                const app = (window as unknown as { opener?: { app?: any } }).opener?.app;
                const plugin = app?.plugins?.plugins?.['novel-writer-ai'];
                return (plugin?.settings?.themeColors?.accent || '').toLowerCase() === '#112233';
            }, undefined, { timeout: 10_000 });
            await page.waitForFunction(() => (
                getComputedStyle(document.documentElement).getPropertyValue('--nw-accent').trim().toLowerCase() === '#112233'
            ), undefined, { timeout: 10_000 });

            // 6) 拆解 LLM 增强：模型下拉只列云端模型，选中的值能持久化
            await api.click('.nw-settings-group[data-group-id="knowledge"]');
            await api.click('.nw-settings-tab[data-tab-id="deconstruction"]');
            await api.waitForSelector('.nw-settings-tab[data-tab-id="deconstruction"].active', { timeout: 10_000 });
            const llmModelSetting = api.locator('.setting-item')
                .filter({ hasText: 'LLM 模型名称' }).first();
            const llmSelect = llmModelSetting.locator('select').first();
            await expect(llmSelect).toBeVisible();
            const llmOptions = await llmSelect.evaluate((el: HTMLSelectElement) => (
                Array.from(el.options).map(option => ({
                    value: option.value,
                    text: option.textContent || '',
                }))
            ));
            const localOptions = llmOptions.filter(option => (
                /:\d+(?:\.\d+)?b|ollama|llama|lmstudio|vllm/i.test(`${option.value} ${option.text}`)
            ));
            expect(localOptions).toEqual([]);
            const providerGroups = await llmSelect.evaluate((el: HTMLSelectElement) => (
                Array.from(el.querySelectorAll('optgroup')).map(group => group.label)
            ));
            expect(providerGroups.length).toBeGreaterThan(0);
            const cloudOption = llmOptions.find(option => option.value.trim().length > 0);
            expect(cloudOption).toBeTruthy();
            await llmSelect.selectOption(cloudOption!.value);
            await page.waitForFunction((model) => {
                const plugin = (window as unknown as { app: any }).app.plugins.plugins['novel-writer-ai'];
                return plugin.settings.deconstructionEngine?.llmModel === model;
            }, cloudOption!.value, { timeout: 10_000 });

            // 搜索过滤：无匹配词时只剩空选项/当前选择
            const searchInput = api.locator('.setting-item')
                .filter({ hasText: '搜索云端模型' }).first().locator('input').first();
            await searchInput.fill('zzz-not-exist');
            await api.waitForTimeout(400);
            const filteredOptions = await llmSelect.evaluate((el: HTMLSelectElement) => (
                Array.from(el.options).map(option => option.value).filter(Boolean)
            ));
            expect(filteredOptions.every(value => value === cloudOption!.value)).toBe(true);
            await searchInput.fill('');

            expect(pageErrors.filter(message => /novel-writer/i.test(message))).toEqual([]);
            await writing.screenshot({ path: 'docs/audits/dev-vault-settings-interaction.png' });
            await recognition.keyboard.press('Escape').catch(() => undefined);
        } finally {
            // 还原本轮改动的设置（避免污染后续开发仓验证）
            if (snapshot) {
                await page.evaluate(async (snap) => {
                    const app = (window as unknown as { app: any }).app;
                    const plugin = app.plugins.plugins['novel-writer-ai'];
                    plugin.settings.defaultWordCount = snap.defaultWordCount;
                    plugin.settings.wordMinRatio = snap.wordMinRatio;
                    plugin.settings.providerKeys = snap.providerKeys;
                    plugin.settings.apiKey = snap.apiKey;
                    plugin.settings.characterRecognitionLayers = snap.layers;
                    plugin.settings.vectorLayer = snap.vectorLayer;
                    plugin.settings.llmLayer = snap.llmLayer;
                    plugin.settings.theme = snap.theme;
                    plugin.settings.themeColors = snap.themeColors;
                    plugin.settings.deconstructionEngine = snap.deconstructionEngine;
                    plugin.injectThemeVariables();
                    // 清掉本轮写入的「不再提示」记忆，避免污染后续交互
                    app.saveLocalStorage('nw-op-confirm:recognition-enable-llm', null);
                    const provider = (plugin.settings.customProviders || [])
                        .find((p: { id: string }) => p.id === snap.providerId);
                    if (provider) provider.disabledModels = snap.disabledModels;
                    await plugin.saveSettings();
                }, snapshot).catch(() => undefined);
            }
            await session.close().catch(() => undefined);
        }
    });

    test('版本历史：工作台保存版本并真实回滚正文', async () => {
        const projectName = `E2E版本${Date.now()}`;
        const projectId = `长篇小说/${projectName}`;
        const bodyPath = `${projectId}/03-大纲与章节/正文/第1卷/第1章_正文.md`;
        const versionIndexPath = path.join(DEV_VAULT, projectId, '_versions', 'chapter', '第1章', 'versions.json');
        const session = await launchObsidian({ path: DEV_VAULT });
        try {
            const { page } = session;
            await waitForPluginLoaded(page);

            await page.evaluate(async ({ projectId, bodyPath }) => {
                const app = (window as unknown as { app: any }).app;
                const plugin = app.plugins.plugins['novel-writer-ai'];
                const adapter = app.vault.adapter;
                await adapter.mkdir('长篇小说').catch(() => undefined);
                await adapter.mkdir(projectId).catch(() => undefined);
                await adapter.write(`${projectId}/.project`, `# ${projectId.split('/').pop()}\n\n## 类型\noriginal\n`);
                await adapter.mkdir(`${projectId}/01-世界架构`).catch(() => undefined);
                await adapter.write(
                    `${projectId}/01-世界架构/世界观总览.md`,
                    '---\n世界名称: E2E 版本\n---\n\n# 世界观\n',
                );
                await adapter.mkdir(`${projectId}/03-大纲与章节/正文/第1卷`).catch(() => undefined);
                await adapter.write(
                    bodyPath,
                    '---\nstatus: pending\nword_count: 0\n---\n\n# 第1章\n\n版本A：雨夜码头的灯灭了一次。\n',
                );
                await new Promise((resolve) => setTimeout(resolve, 500));
                plugin.openChapterInFullWriter(projectId, bodyPath);
            }, { projectId, bodyPath });

            const ws = page.locator('.novel-writer-fw-workspace').first();
            await expect(ws).toBeVisible({ timeout: 30_000 });

            // 1) 在工作台点「版本」→ 保存当前版本，断言版本索引真实落盘
            const findVersionPage = async () => {
                for (const candidate of page.context().pages()) {
                    if (await candidate.locator('.novel-writer-version-modal').count().catch(() => 0) > 0) {
                        return candidate;
                    }
                }
                return null;
            };
            const openVersions = async () => {
                await page.locator('.novel-writer-fw-titlebar button[title*="版本历史"]').first().click();
                let versionPage = null;
                for (let i = 0; i < 40 && !versionPage; i += 1) {
                    versionPage = await findVersionPage();
                    if (!versionPage) await page.waitForTimeout(250);
                }
                expect(versionPage).not.toBeNull();
                const modal = versionPage!.locator('.novel-writer-version-modal').first();
                await expect(modal).toBeVisible({ timeout: 10_000 });
                return { page: versionPage!, modal };
            };
            const opened1 = await openVersions();
            await opened1.modal.locator('button', { hasText: '保存当前版本' }).first().click();
            await expect.poll(() => fs.existsSync(versionIndexPath), { timeout: 10_000 }).toBe(true);
            const firstIndex = JSON.parse(fs.readFileSync(versionIndexPath, 'utf8'));
            expect(firstIndex.versions).toHaveLength(1);
            expect(firstIndex.versions[0].contentKey).toBe('第1章');

            // 2) 改正文为版本B，重新打开模态再存一版
            await page.evaluate(async ({ bodyPath }) => {
                const app = (window as unknown as { app: any }).app;
                await app.vault.adapter.write(
                    bodyPath,
                    '---\nstatus: pending\nword_count: 0\n---\n\n# 第1章\n\n版本B：码头只剩雨声。\n',
                );
            }, { bodyPath });
            await opened1.page.keyboard.press('Escape');
            await page.waitForTimeout(400);
            const opened2 = await openVersions();
            const modal2 = opened2.modal;
            await modal2.locator('button', { hasText: '保存当前版本' }).first().click();
            await expect.poll(() => {
                if (!fs.existsSync(versionIndexPath)) return 0;
                try {
                    return (JSON.parse(fs.readFileSync(versionIndexPath, 'utf8')).versions || []).length;
                } catch {
                    return 0;
                }
            }, { timeout: 10_000 }).toBeGreaterThanOrEqual(2);

            // 3) 选最旧版本（v1）并回滚，断言正文真实变回版本A
            const items = modal2.locator('.nw-version-item');
            await expect(items.first()).toBeVisible();
            await items.last().click();
            await opened2.page.waitForTimeout(300);
            await modal2.locator('.nw-version-item').last().locator('button', { hasText: '回滚到此版本' }).click();
            await opened2.page.getByRole('button', { name: '确认回滚' }).click();
            await expect.poll(async () => page.evaluate(async ({ bodyPath }) => {
                const app = (window as unknown as { app: any }).app;
                return await app.vault.adapter.read(bodyPath);
            }, { bodyPath }), { timeout: 15_000 }).toContain('版本A');
            const rolledBack = await page.evaluate(async ({ bodyPath }) => {
                const app = (window as unknown as { app: any }).app;
                return await app.vault.adapter.read(bodyPath);
            }, { bodyPath });
            expect(rolledBack).not.toContain('版本B');
            expect(fs.existsSync(path.join(DEV_VAULT, projectId, '_versions', 'rollback-history.json'))).toBe(true);
        } finally {
            await session.close().catch(() => undefined);
            const dir = path.join(DEV_VAULT, projectId);
            if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});
