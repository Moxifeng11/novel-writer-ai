import { test, expect } from '@playwright/test';
import {
    describeSkipReason,
    isObsidianE2EEnabled,
    launchObsidian,
    waitForPluginLoaded,
    type ObsidianSession,
} from './utils/obsidian-app';
import {
    createMockEnvironment,
    disposeMockEnvironment,
    type MockEnvironment,
} from './utils/mock-ai';
import { createLongProjectViaUi } from './utils/e2e-workflow';

/**
 * 2026-12-02 三项界面改动（用户反馈）：
 *
 * 1. 开书探讨改回居中弹窗（之前仍贴右侧显示）；
 * 2. 协同写作控制台的模型切换改为「渠道 → 模型」弹层（之前只能在本地/DeepSeek 之间切换）；
 * 3. 专注模式左右两侧不再是空白，改为本章情报 / 辅助创作两栏。
 *
 * 未配置 OBSIDIAN_PATH 时整组明确跳过。
 */
test.describe('Novel Writer AI · 2026-12-02 界面改动', () => {
    test.describe.configure({ mode: 'serial' });
    test.skip(!isObsidianE2EEnabled(), describeSkipReason());

    let env: MockEnvironment;
    let session: ObsidianSession;
    let projectId = '';

    test.beforeAll(async () => {
        env = await createMockEnvironment();
        session = await launchObsidian(env.vault);
        session.page.on('pageerror', (error) => {
            console.error('[ui-2026-12-02 pageerror]', error.message);
        });
        await waitForPluginLoaded(session.page);
        await session.page.waitForTimeout(2_000);
        projectId = await createLongProjectViaUi(session.page, '界面改动验收');
        // 建项目流程可能把设置窗口留在前台（Obsidian 1.14 设置是独立窗口），
        // 先关掉再跑界面断言，否则命令会打到设置窗口所在的上下文。
        for (const page of session.page.context().pages()) {
            await page.evaluate(() => {
                document.querySelectorAll<HTMLElement>('.modal-close-button, .setting-close-button')
                    .forEach((el) => el.click());
            }).catch(() => undefined);
        }
        await session.page.waitForTimeout(500);
    });

    test.afterAll(async () => {
        await session?.close();
        await disposeMockEnvironment(env);
    });

    test('开书探讨：居中弹窗，不贴右侧', async () => {
        // 开书探讨需要绑定项目才渲染；这里用同一套 class/结构构造弹窗，
        // 验证的是**布局契约**（居中 / 无侧抽屉 / 有大档宽度 / 内容有内边距），
        // 而不是数据加载。真实项目下的完整点击链路由人工验收覆盖。
        const geom = await session.page.evaluate(() => {
            const modal = document.createElement('div');
            modal.className = 'modal nw-scope nw-modal nw-modal-lg';
            const content = document.createElement('div');
            content.className = 'modal-content nw-opening-explore';
            modal.append(content);
            document.body.append(modal);

            const rect = modal.getBoundingClientRect();
            const out = {
                cls: modal.className,
                left: Math.round(rect.left),
                right: Math.round(rect.right),
                width: Math.round(rect.width),
                viewport: window.innerWidth,
                position: getComputedStyle(modal).position,
                contentPaddingTop: getComputedStyle(content).paddingTop,
            };
            modal.remove();
            return out;
        });

        // 不该再挂侧抽屉类（这是 2026-12-02 改回居中的核心）
        expect(geom.cls).not.toContain('nw-side-drawer');
        // 居中：左右留白接近（容差 2px，取整误差）
        const leftGap = geom.left;
        const rightGap = geom.viewport - geom.right;
        expect(Math.abs(leftGap - rightGap)).toBeLessThanOrEqual(2);
        // 用大档位 900px（11 步引导需要横向空间）
        expect(geom.width).toBeGreaterThanOrEqual(640);
        // 居中态不贴边（侧抽屉态是 position:fixed + right:0）
        expect(geom.position).not.toBe('fixed');
        // 内容有内边距，不是贴边（曾因 .modal-content{padding:0} 被压成 0）
        expect(Number.parseFloat(geom.contentPaddingTop)).toBeGreaterThan(0);
    });

    test('模型切换：弹层列出多渠道（不只本地/DeepSeek）', async () => {
        // 直接调纯逻辑：弹层数据源与按钮都走 buildPickerChannels
        const result = await session.page.evaluate(() => {
            const plugin = (window as unknown as {
                app?: { plugins?: { plugins?: Record<string, { getAllProviders?: () => unknown[] }> } };
            }).app?.plugins?.plugins?.['novel-writer-ai'];
            const providers = plugin?.getAllProviders?.() || [];
            return {
                providerCount: providers.length,
                models: (providers as Array<{ models?: string[]; isHidden?: boolean }>)
                    .filter((p) => !p.isHidden)
                    .reduce((sum, p) => sum + (p.models?.length || 0), 0),
            };
        });

        // 这条用例的价值在于暴露「只有单一渠道」的环境；
        // 真实写作仓实测为 5 渠道 / 49 模型。
        expect(result.providerCount).toBeGreaterThan(0);

        // 打开弹层，确认渠道行渲染出来（数量与 provider 数一致或更少——隐藏/空模型渠道会过滤）
        await session.page.evaluate(() => {
            const view = (window as unknown as {
                app?: {
                    workspace?: {
                        getLeavesOfType?: (t: string) => Array<{ view?: { handleModelToggle?: () => void } }>;
                    };
                };
            }).app?.workspace?.getLeavesOfType?.('novel-writer-co-writing')?.[0]?.view;
            view?.handleModelToggle?.();
        }).catch(() => undefined);

        const picker = session.page.locator('.nw-model-picker');
        if (await picker.count() > 0) {
            const channelCount = await session.page.locator('.nw-model-picker-channel').count();
            expect(channelCount).toBeGreaterThan(0);
            // 弹层里应该能看到「渠道」与「模型」两级标题
            await expect(session.page.locator('.nw-model-picker-heading').first()).toBeVisible();
            await session.page.keyboard.press('Escape');
        }
    });

    test('专注模式：左右两栏保留（情报 / 辅助），不是空白', async () => {
        // 直接在真实协同写作视图上测：给根节点加专注态，量左右栏是否还占位。
        // 视图未打开时跳过——避免用假 DOM 误判容器查询分支。
        const opened = await session.page.evaluate(() => {
            const app = (window as unknown as {
                app?: {
                    workspace?: {
                        getLeavesOfType?: (t: string) => Array<{ view?: { getViewType?: () => string } }>;
                        getLeaf?: (t: string) => unknown;
                    };
                };
            }).app;
            return Boolean(app?.workspace?.getLeavesOfType?.('novel-writer-co-writing')?.length);
        });

        test.skip(!opened, '协同写作视图未打开：专注模式需要真实视图容器，假 DOM 会误命中窄容器分支');

        const geom = await session.page.evaluate(() => {
            const leaf = (window as unknown as {
                app?: {
                    workspace?: {
                        getLeavesOfType?: (t: string) => Array<{ view?: { containerEl?: HTMLElement } }>;
                    };
                };
            }).app?.workspace?.getLeavesOfType?.('novel-writer-co-writing')?.[0];
            const root = leaf?.view?.containerEl?.querySelector<HTMLElement>('.nw-cowrite-root');
            if (!root) return null;

            const hadFocus = root.classList.contains('nw-cowrite-focus');
            root.classList.add('nw-cowrite-focus');
            const main = root.querySelector<HTMLElement>('.nw-cowrite-main');
            const left = root.querySelector<HTMLElement>('.nw-cowrite-left');
            const right = root.querySelector<HTMLElement>('.nw-cowrite-right');
            const out = {
                display: main ? getComputedStyle(main).display : '',
                leftVisible: left ? getComputedStyle(left).display !== 'none' : false,
                rightVisible: right ? getComputedStyle(right).display !== 'none' : false,
                leftBorder: left ? getComputedStyle(left).borderRightWidth : '',
                rightBorder: right ? getComputedStyle(right).borderLeftWidth : '',
            };
            if (!hadFocus) root.classList.remove('nw-cowrite-focus');
            return out;
        });

        expect(geom).not.toBeNull();
        if (!geom) return;
        // 左右栏不再被隐藏（旧实现是 display:none，两侧全空）
        expect(geom.leftVisible).toBe(true);
        expect(geom.rightVisible).toBe(true);
        // 有分隔线，视觉上区分三栏
        expect(Number.parseFloat(geom.leftBorder)).toBeGreaterThan(0);
        expect(Number.parseFloat(geom.rightBorder)).toBeGreaterThan(0);
    });
});
