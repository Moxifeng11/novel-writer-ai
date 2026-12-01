/**
 * dev-vault-p0p3-acceptance.spec.ts — P0–P3 实机验收（开发 vault）
 *
 * 只在 E2E_P0P3=1 且 E2E_DEV_VAULT=<路径> 时运行；默认 skip，不污染常规 E2E。
 * 覆盖四块交付：
 * - P0 专注模式「分镜卡体检」卡片（完整率、缺失字段、跳转按钮）与章节生产状态条
 * - P1 协同写作场景卡 Tab、带章节的质量闭环入口、状态栏阶段
 * - P2 知识库「语料库」页签：从向量构建 → 条目落盘 → 停用持久化
 * - P3 读者预览：按段揭示（revealAfter 锚点）、互动点渲染、选择落盘、结果导出、正文零改动
 * 截图写入 <开发 vault>/_verify/p0p3-<时间戳>/；临时项目、种子向量与语料索引在 finally 清理。
 */
import { test, expect, type Page } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
    isObsidianE2EEnabled,
    launchObsidian,
    waitForPluginLoaded,
} from './utils/obsidian-app';

const DEV_VAULT = String(process.env.E2E_DEV_VAULT || '').trim();
const RUN = isObsidianE2EEnabled() && process.env.E2E_P0P3 === '1'
    && DEV_VAULT.length > 0 && fs.existsSync(DEV_VAULT);

/** 插件数据目录（不是 vault 根，语料库与向量都在这里） */
const pluginDataDir = (): string => path.join(DEV_VAULT, '.obsidian', 'plugins', 'novel-writer-ai', 'data');
const VECTOR_FILE = (): string => path.join(pluginDataDir(), 'knowledge-vectors', 'canon-p0p3-acceptance.json');
const CORPUS_FILE = (): string => path.join(pluginDataDir(), 'knowledge-corpus', 'index.json');

const STAGE_LABELS = ['未开始', '已规划', '已起草', '已质检', '已结算'];
const STAGE_PATTERN = new RegExp(STAGE_LABELS.join('|'));

const SCENE_EXPAND = [
    '## 场景1：巷口堵截',
    'pov: 沈砚',
    'time: 子时',
    'location: 城南巷口',
    'entry_state: 警觉',
    'objective: 甩掉追兵',
    'conflict: 三面被围',
    'turn: 玉佩裂纹发光',
    'exit_state: 跃上屋脊',
    'emotion_arc: 冷静(2) → 紧绷(6) → 决绝(8)',
    'foreshadow_plant: 玉佩裂纹',
    'foreshadow_recover: 母亲遗言',
    'craft_notes: 短句加速',
    '',
    '## 场景2：屋脊追逐',
    'pov: 沈砚',
    'objective: 甩开屋顶追兵',
    '',
].join('\n');

/** 互动点的提问文案（后面按它定位卡片） */
const CHOICE_PROMPT = '巷口三面堵截，你怎么选？';
const COMMENT_PROMPT = '你觉得玉佩裂纹代表什么？';

/** 三段正文：第二段作为 revealAfter 锚点，第三段之后用于确认揭示位置 */
const BODY_TEXT = [
    '---',
    'status: pending',
    'word_count: 0',
    '---',
    '',
    '# 第1章',
    '',
    '占位，等待生成。巷口的风贴着墙根走。',
    '',
    '沈砚停在拐角，听见脚步。',
    '',
    '他翻上屋脊，玉佩在掌心裂开。',
    '',
].join('\n');
const ANCHOR_TEXT = '听见脚步';

/** 在全部窗口里找第一个包含 selector 的页面（弹窗可能开在独立窗口） */
async function findPageWith(page: Page, selector: string, timeoutMs = 30_000): Promise<Page> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        for (const candidate of page.context().pages()) {
            if (candidate.isClosed()) continue;
            try {
                if (await candidate.locator(selector).first().count() > 0) return candidate;
            } catch { // silent-ok: 页面切换中，下一轮再探测
                // 页面正在导航/关闭
            }
        }
        await page.waitForTimeout(200);
    }
    throw new Error(`等待包含 ${selector} 的页面超时`);
}

/** 打点日志：list reporter 会即时装出，用来定位卡在哪一步 */
function step(name: string): void {
    console.log('P0P3_STEP ' + name);
}

/**
 * 关掉某页面上的模态框：先真点击关闭按钮，失败退到 Esc，再退到 DOM 点击。
 *
 * 关键点：Playwright 默认 action 超时为 0（跟随 test timeout），
 * 不带 timeout 的 click 一旦被遮挡就会静默吃掉整个用例预算——
 * 所以这里所有点击都显式带 timeout，并以根节点消失作为完成判据。
 */
async function closeModal(page: Page, rootSelector: string): Promise<void> {
    const root = page.locator(rootSelector).first();
    if (await root.count() === 0) return;
    const container = page.locator('.modal-container').filter({ has: page.locator(rootSelector) }).last();
    const closeBtn = container.locator('.modal-close-button').first();
    try {
        await closeBtn.click({ timeout: 5_000 });
    } catch { // silent-ok: 关不掉时退到 Esc / DOM 点击
        await page.keyboard.press('Escape').catch(() => undefined);
        await page.waitForTimeout(300);
        if (await root.count() > 0) {
            await page.evaluate((selector) => {
                const el = document.querySelector(selector);
                const host = el?.closest('.modal-container') || el;
                const btn = host?.querySelector('.modal-close-button') as HTMLElement | null;
                btn?.click();
            }, rootSelector).catch(() => undefined);
        }
    }
    await expect(root).toBeHidden({ timeout: 10_000 });
}

/** 轮询磁盘 JSON，直到 predicate 成立 */
async function waitForJson<T>(file: string, predicate: (data: T) => boolean, timeoutMs = 25_000): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    let last = '';
    while (Date.now() < deadline) {
        if (fs.existsSync(file)) {
            try {
                const raw = fs.readFileSync(file, 'utf8');
                last = raw;
                const data = JSON.parse(raw) as T;
                if (predicate(data)) return data;
            } catch { // silent-ok: 正在写入，下一轮再读
                // 半截 JSON
            }
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error(`等待 JSON 条件超时：${file}；最后内容 ${last.slice(0, 500)}`);
}

/** 轮询磁盘文本，直到 predicate 成立 */
async function waitForText(file: string, predicate: (text: string) => boolean, timeoutMs = 25_000): Promise<string> {
    const deadline = Date.now() + timeoutMs;
    let last = '';
    while (Date.now() < deadline) {
        if (fs.existsSync(file)) {
            const raw = fs.readFileSync(file, 'utf8');
            last = raw;
            if (predicate(raw)) return raw;
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error(`等待文本条件超时：${file}；最后内容 ${last.slice(0, 500)}`);
}
test.describe('P0–P3 实机验收（开发 vault）', () => {
    // skip-reason: 默认不跑；需要 E2E_P0P3=1 + E2E_DEV_VAULT 显式开启，避免误连写作仓
    test.skip(!RUN, '未设置 E2E_P0P3=1 / E2E_DEV_VAULT 或 Obsidian E2E 未启用，跳过 P0–P3 实机验收');

    test.beforeAll(() => {
        const repoMain = path.resolve(__dirname, '..', '..', 'main.js');
        const devMain = path.join(DEV_VAULT, '.obsidian', 'plugins', 'novel-writer-ai', 'main.js');
        if (fs.existsSync(repoMain) && fs.existsSync(devMain)
            && fs.statSync(devMain).mtimeMs < fs.statSync(repoMain).mtimeMs) {
            throw new Error(`开发 vault 产物落后于仓内 main.js，请先运行：node scripts/dev-vault.mjs sync --vault=${DEV_VAULT}`);
        }
    });

    test('分镜卡体检 / 协同写作 / 语料库 / 读者互动 在真实 vault 可点可用', async () => {
        test.setTimeout(600_000);
        const stamp = Date.now();
        const projectId = `长篇小说/验收P0P3-${stamp}`;
        const bodyPath = `${projectId}/03-大纲与章节/正文/第1卷/第1章_正文.md`;
        const stepDir = `${projectId}/03-大纲与章节/步骤结果/第1卷/第1章`;
        const bodyAbs = path.join(DEV_VAULT, bodyPath);
        const responsesAbs = path.join(DEV_VAULT, projectId, '05-读者互动', 'responses', '第1章.json');
        const exportAbs = path.join(DEV_VAULT, projectId, '05-读者互动', '导出', '第1章-互动结果.md');
        const shots = path.join(DEV_VAULT, '_verify', `p0p3-${stamp}`);
        fs.mkdirSync(shots, { recursive: true });

        // 语料索引可能已有用户数据：先备份，测完还原
        const corpusBackup = fs.existsSync(CORPUS_FILE()) ? fs.readFileSync(CORPUS_FILE()) : null;
        // 种子向量：没有 modelId/dimensionCount → embedding 指纹校验按旧文件兼容策略加载
        fs.mkdirSync(path.dirname(VECTOR_FILE()), { recursive: true });
        fs.writeFileSync(VECTOR_FILE(), JSON.stringify({
            bookId: 'canon:验收语料',
            bookName: '验收语料',
            samples: [
                {
                    id: 'acc-technique',
                    bookId: 'canon:验收语料',
                    bookName: '验收语料',
                    dimension: 'technique',
                    category: '寒夜追逐',
                    sample: '雨夜追逐戏：脚步、喘息与心跳三拍递进，最后用一声犬吠收束。',
                    vector: [0.11, 0.22, 0.33, 0.44],
                },
                {
                    id: 'acc-foreshadow',
                    bookId: 'canon:验收语料',
                    bookName: '验收语料',
                    dimension: 'foreshadow',
                    category: '玉佩裂纹',
                    sample: '把主角的护身符提前写出一道裂纹，等到母亲遗言揭晓时才回收。',
                    vector: [0.21, 0.32, 0.43, 0.54],
                },
                {
                    id: 'acc-structure',
                    bookId: 'canon:验收语料',
                    bookName: '验收语料',
                    dimension: 'structure',
                    category: '双线并行',
                    sample: '明线追兵、暗线旧案，每两场互换一次视角，靠同一件信物咬合。',
                    vector: [0.31, 0.42, 0.53, 0.64],
                },
            ],
        }, null, 2), 'utf8');

        const session = await launchObsidian({ path: DEV_VAULT });
        try {
            const { page } = session;
            await waitForPluginLoaded(page);
            await page.setViewportSize({ width: 1440, height: 900 }).catch(() => undefined);
            // 所有 action 都给 20s 上限：默认 0 会让被遮挡的点击吃掉整个 600s 预算
            page.context().setDefaultTimeout(20_000);

            // ---------- 夹具：临时项目 + 场景卡 + 互动点 ----------
            await page.evaluate(async (input) => {
                const app = (window as unknown as { app: any }).app;
                const plugin = app.plugins.plugins['novel-writer-ai'];
                const adapter = app.vault.adapter;
                const name = input.projectId.split('/').pop();
                await adapter.mkdir('长篇小说').catch(() => undefined);
                await adapter.mkdir(input.projectId).catch(() => undefined);
                await adapter.write(`${input.projectId}/.project`, `# ${name}\n\n## 类型\noriginal\n`);
                await adapter.mkdir(`${input.projectId}/01-世界架构`).catch(() => undefined);
                await adapter.write(
                    `${input.projectId}/01-世界架构/世界观总览.md`,
                    '---\n世界名称: P0P3 验收\n---\n\n# 世界观\n',
                );
                await adapter.mkdir(`${input.projectId}/03-大纲与章节/正文/第1卷`).catch(() => undefined);
                await adapter.write(input.bodyPath, input.bodyText);
                await adapter.mkdir(input.stepDir).catch(() => undefined);
                await adapter.write(`${input.stepDir}/第1章_Scene展开.md`, input.sceneExpand);
                await adapter.write(
                    `${input.stepDir}/第1章_大纲摘要.md`,
                    '# 第1章 巷口\n\n沈砚在城南巷口被围，靠玉佩裂纹翻上屋脊脱身。\n',
                );
                await adapter.mkdir(`${input.projectId}/05-读者互动`).catch(() => undefined);
                await adapter.write(
                    `${input.projectId}/05-读者互动/interactions.json`,
                    JSON.stringify({
                        version: 1,
                        points: [
                            {
                                id: 'ri-choice',
                                chapter: '第1章',
                                sceneIndex: 1,
                                type: 'choice',
                                prompt: input.choicePrompt,
                                options: ['破门', '退走'],
                                revealAfter: input.anchorText,
                            },
                            {
                                id: 'ri-comment',
                                chapter: '第1章',
                                sceneIndex: 2,
                                type: 'comment',
                                prompt: input.commentPrompt,
                                options: [],
                            },
                        ],
                    }, null, 2),
                );
                await new Promise((resolve) => setTimeout(resolve, 800));
                plugin.openChapterInFullWriter(input.projectId, input.bodyPath);
            }, {
                projectId,
                bodyPath,
                stepDir,
                bodyText: BODY_TEXT,
                sceneExpand: SCENE_EXPAND,
                choicePrompt: CHOICE_PROMPT,
                commentPrompt: COMMENT_PROMPT,
                anchorText: ANCHOR_TEXT,
            });

            await page.waitForFunction(() => {
                const plugin = (window as unknown as { app: any }).app.plugins.plugins['novel-writer-ai'];
                return !!plugin?.getWorkbenchContext?.()?.project;
            }, undefined, { timeout: 30_000 });
            await page.evaluate((input) => {
                const plugin = (window as unknown as { app: any }).app.plugins.plugins['novel-writer-ai'];
                plugin._workbenchContext = {
                    project: input.projectId,
                    volume: '第1卷',
                    chapterName: '第1章',
                    chapterNum: 1,
                    chapDir: input.stepDir,
                };
            }, { projectId, stepDir });

            // ---------- P0：分镜卡体检 + 生产状态条 ----------
            await expect(page.locator('.novel-writer-fw-workspace').first()).toBeVisible({ timeout: 30_000 });
            const audit = page.locator('.nw-fw-scene-audit').first();
            await expect(audit).toBeVisible({ timeout: 20_000 });
            await audit.locator('.nw-fw-scene-audit-refresh').click();

            const summary = audit.locator('.nw-fw-scene-audit-summary');
            await expect(summary).toContainText('1/2 完整', { timeout: 15_000 });
            await expect(summary.locator('.nw-fw-scene-audit-coverage')).toHaveText('完整率 50%');

            const rows = audit.locator('.nw-fw-scene-audit-row');
            await expect(rows).toHaveCount(1);
            await expect(rows.first().locator('.nw-fw-scene-audit-scene')).toContainText('场景 2');
            const missing = await rows.first().locator('.nw-fw-scene-audit-missing').innerText();
            for (const field of ['时间', '地点', '冲突', '转折', '离场状态']) {
                expect(missing, `缺失字段应包含 ${field}`).toContain(field);
            }
            await expect(audit.locator('.nw-fw-scene-audit-open')).toBeVisible();

            const fwStage = page.locator('.nw-fw-stage').first();
            await expect(fwStage).toHaveText(STAGE_PATTERN, { timeout: 20_000 });
            const fwStageText = await fwStage.innerText();
            const fwStageBlocked = await page.evaluate(() => {
                const el = document.querySelector('.nw-fw-stage');
                return { blocked: !!el?.classList.contains('nw-fw-stage--blocked'), title: el?.getAttribute('title') || '' };
            });
            console.log('P0P3_FW_STAGE ' + JSON.stringify({ stage: fwStageText, ...fwStageBlocked }));
            expect(fwStageBlocked.blocked, '场景卡不完整时状态条应标记阻塞').toBe(true);
            await page.screenshot({ path: path.join(shots, 'A-full-writer-audit.png') });

            // ---------- P3：读者预览（按段揭示 + 选择落盘 + 导出 + 正文零改动） ----------
            const bodyBefore = fs.readFileSync(bodyAbs, 'utf8');
            await page.evaluate(async () => {
                const plugin = (window as unknown as { app: any }).app.plugins.plugins['novel-writer-ai'];
                await plugin.openReaderPreview();
            });
            const rpPage = await findPageWith(page, '.nw-reader-preview');
            await expect(rpPage.locator('.nw-reader-preview')).toBeVisible();
            await rpPage.locator('.nw-rp-header select.dropdown').selectOption(projectId);
            const chapterItem = rpPage.locator('.nw-rp-chapter').filter({ hasText: '第1章' }).first();
            await expect(chapterItem).toBeVisible({ timeout: 15_000 });
            await chapterItem.click();
            await expect(rpPage.locator('.nw-rp-body-text')).toContainText('占位，等待生成。');
            const interactions = rpPage.locator('.nw-rp-interaction');
            await expect(interactions).toHaveCount(2, { timeout: 15_000 });

            // 按段揭示：ri-choice 锚在「听见脚步」段之后，ri-comment 无锚点留在末尾
            const layout = await rpPage.evaluate((anchor) => {
                const paragraphs = Array.from(document.querySelectorAll('.nw-rp-body-text .nw-rp-paragraph')) as HTMLElement[];
                const anchorIndex = paragraphs.findIndex((el) => (el.textContent || '').includes(anchor));
                const inlineCards = Array.from(document.querySelectorAll('.nw-rp-body-text .nw-rp-interaction')) as HTMLElement[];
                return {
                    paragraphs: paragraphs.length,
                    anchorIndex,
                    inlineCards: inlineCards.length,
                    cardRightAfterAnchor: anchorIndex >= 0 && inlineCards.length === 1
                        && paragraphs[anchorIndex].nextElementSibling === inlineCards[0],
                    trailingCards: document.querySelectorAll('.nw-rp-interactions .nw-rp-interaction').length,
                    anchorHints: document.querySelectorAll('.nw-rp-interaction-hint').length,
                };
            }, ANCHOR_TEXT);
            console.log('P0P3_READER_LAYOUT ' + JSON.stringify(layout));
            expect(layout.paragraphs, '正文应按空行切段').toBe(4);
            expect(layout.anchorIndex, '应找到 revealAfter 锚点所在段落').toBeGreaterThanOrEqual(0);
            expect(layout.inlineCards, '锚点互动点应内联到正文').toBe(1);
            expect(layout.cardRightAfterAnchor, '互动点卡片应紧跟锚点段落').toBe(true);
            expect(layout.trailingCards, '无锚点互动点应留在正文末尾').toBe(1);
            expect(layout.anchorHints, '无锚点互动点不应显示锚点缺失提示').toBe(0);
            await rpPage.screenshot({ path: path.join(shots, 'D-reader-preview-anchored.png') });

            const choiceCard = rpPage.locator('.nw-rp-interaction').filter({ hasText: CHOICE_PROMPT }).first();
            await expect(choiceCard).toBeVisible();
            await choiceCard.locator('.nw-rp-options button').filter({ hasText: '破门' }).first().click();
            await expect(rpPage.locator('.nw-rp-interaction-selected')).toContainText('已选择：破门', { timeout: 15_000 });

            const responseFile = await waitForJson<{ responses: Array<{ interactionId: string; choice: string }> }>(
                responsesAbs,
                (data) => Array.isArray(data.responses)
                    && data.responses.some((item) => item.interactionId === 'ri-choice' && item.choice === '破门'),
            );
            console.log('P0P3_READER_RESPONSES ' + JSON.stringify(responseFile.responses));
            expect(fs.readFileSync(bodyAbs, 'utf8'), '读者互动不得改动正文').toBe(bodyBefore);

            // 导出互动结果：Markdown 落 05-读者互动/导出/，正文仍然零改动
            await rpPage.locator('.nw-rp-export').first().click({ timeout: 10_000 });
            const report = await waitForText(exportAbs, (text) => text.includes('破门 1'));
            console.log('P0P3_READER_EXPORT ' + JSON.stringify({ file: exportAbs, bytes: report.length }));
            expect(report).toContain('# 读者互动结果 · 第1章');
            expect(report).toContain('破门 1 · 退走 0');
            expect(report).toContain('读到「听见脚步」后');
            expect(report).toContain('正文末尾');
            expect(fs.readFileSync(bodyAbs, 'utf8'), '导出不得改动正文').toBe(bodyBefore);
            await rpPage.screenshot({ path: path.join(shots, 'D-reader-preview.png') });

            // ---------- P1：协同写作（阶段 / 更多工具 / 场景卡 Tab / 语料区） ----------
            await page.evaluate(async (input) => {
                const plugin = (window as unknown as { app: any }).app.plugins.plugins['novel-writer-ai'];
                await plugin.activateCoWritingView(input.projectId, '第1章', '第1卷', 1);
            }, { projectId });
            const cwPage = await findPageWith(page, '.nw-cowrite-root');
            await expect(cwPage.locator('.nw-cowrite-root')).toBeVisible();

            const cwStage = cwPage.locator('.nw-cowrite-stage').first();
            await expect(cwStage).toHaveText(STAGE_PATTERN, { timeout: 20_000 });
            const cwStageText = await cwStage.innerText();
            console.log('P0P3_CW_STAGE ' + cwStageText);

            step('toggle-tools');
            await cwPage.locator('.nw-cowrite-tools-toggle').first().click({ timeout: 15_000 });
            const toolsPanel = cwPage.locator('.nw-cowrite-tools-panel').first();
            await expect(toolsPanel).toHaveClass(/is-open/, { timeout: 10_000 });
            step('open-quality-loop');
            await cwPage.locator('.nw-cowrite-tool-btn[title*="质量闭环"]').first().click({ timeout: 15_000 });
            const qualityPage = await findPageWith(page, '.nw-quality-loop');
            await expect(qualityPage.locator('.nw-quality-loop')).toBeVisible({ timeout: 20_000 });
            await qualityPage.screenshot({ path: path.join(shots, 'B-quality-loop.png') });
            step('close-quality-loop');
            await closeModal(qualityPage, '.nw-quality-loop');
            step('quality-loop-closed');

            const scenesHeader = cwPage.locator('.nw-cowrite-tab-header[data-tab="scenes"]').first();
            await expect(scenesHeader).toBeVisible({ timeout: 10_000 });
            step('click-scenes-tab');
            await scenesHeader.click({ timeout: 10_000 });
            await expect(scenesHeader).toHaveClass(/is-active/, { timeout: 10_000 });
            step('scenes-tab-active');
            const sceneTab = cwPage.locator('.nw-cowrite-tab-content[data-tab="scenes"]').first();
            await expect(sceneTab).toBeVisible({ timeout: 15_000 });
            const sceneItems = cwPage.locator('.nw-cowrite-tab-content[data-tab="scenes"] .nw-so-item');
            await expect(sceneItems).toHaveCount(2, { timeout: 15_000 });
            step('click-scene-item');
            await sceneItems.first().click({ timeout: 10_000 });
            await cwPage.screenshot({ path: path.join(shots, 'B-co-writing.png') });
            step('click-interaction-btn');
            await cwPage.locator('.nw-so-toolbar button.nw-scene-outline-btn[title="编辑读者互动点"]')
                .first().click({ timeout: 10_000 });

            const riPage = await findPageWith(page, '.nw-reader-interaction-modal');
            await expect(riPage.locator('.nw-reader-interaction-modal')).toBeVisible({ timeout: 20_000 });
            await expect(riPage.locator('.nw-ri-item')).toHaveCount(1, { timeout: 15_000 });
            await riPage.locator('.nw-ri-form input.nw-ri-input').first().fill('你会先救谁？');
            await riPage.locator('.nw-ri-form textarea.nw-ri-input').fill('先救师妹\n先追玉佩');
            step('save-interaction');
            await riPage.locator('.nw-ri-actions button.mod-cta').click({ timeout: 10_000 });
            await expect(riPage.locator('.nw-ri-item')).toHaveCount(2, { timeout: 20_000 });
            await riPage.screenshot({ path: path.join(shots, 'B-reader-interaction-modal.png') });
            step('close-interaction');
            await closeModal(riPage, '.nw-reader-interaction-modal');

            // 新互动点确实落到项目文件里
            const interactionsFile = await waitForJson<{ points: Array<{ prompt: string }> }>(
                path.join(DEV_VAULT, projectId, '05-读者互动', 'interactions.json'),
                (data) => Array.isArray(data.points) && data.points.some((point) => point.prompt === '你会先救谁？'),
            );
            console.log('P0P3_INTERACTIONS ' + interactionsFile.points.length);

            step('click-knowledge-tab');
            const knowledgeHeader = cwPage.locator('.nw-cowrite-tab-header[data-tab="knowledge"]').first();
            await knowledgeHeader.click({ timeout: 10_000 });
            await expect(knowledgeHeader).toHaveClass(/is-active/, { timeout: 10_000 });
            await expect(cwPage.locator('.nw-cowrite-corpus-title')).toBeVisible({ timeout: 15_000 });
            step('corpus-panel-visible');
            await cwPage.screenshot({ path: path.join(shots, 'B-corpus-panel.png') });

            // ---------- P2：知识库语料库构建 + 停用 ----------
            await page.evaluate(async () => {
                const plugin = (window as unknown as { app: any }).app.plugins.plugins['novel-writer-ai'];
                await plugin.openKnowledgeBaseView();
            });
            step('open-kb-view');
            const kbPage = await findPageWith(page, '.nw-kb-nav-item');
            await kbPage.locator('.nw-kb-nav-item').filter({ hasText: '语料库' }).first().click({ timeout: 10_000 });
            await expect(kbPage.locator('.nw-kb-corpus-tab')).toBeVisible({ timeout: 15_000 });
            step('build-corpus');
            const diagStore = async (label: string) => {
                const info = await kbPage.evaluate(() => {
                    const app = (window as unknown as { app: any }).app;
                    const plugin = app.plugins.plugins['novel-writer-ai'];
                    const store = plugin?.knowledgeVectorStore;
                    const notices = Array.from(document.querySelectorAll('.notice')).map((el) => (el as HTMLElement).textContent);
                    return {
                        hasPlugin: Boolean(plugin),
                        hasStore: Boolean(store),
                        samples: store?.getAllSamples?.().length ?? -1,
                        books: store?.getLoadedBookIds?.() ?? null,
                        isLoaded: store?.isLoaded?.() ?? null,
                        currentModelId: store?.getCurrentModelId?.() ?? null,
                        notices,
                    };
                });
                console.log('P0P3_KB_DIAG ' + label + ' ' + JSON.stringify(info));
            };
            await diagStore('before-click');
            console.log('P0P3_KB_FILES before ' + JSON.stringify({
                seedExists: fs.existsSync(VECTOR_FILE()),
                files: fs.existsSync(path.dirname(VECTOR_FILE())) ? fs.readdirSync(path.dirname(VECTOR_FILE())) : [],
            }));
            await kbPage.locator('.nw-kb-corpus-toolbar button').filter({ hasText: '从拆解结果构建' })
                .first().click({ timeout: 10_000 });
            await new Promise((resolve) => setTimeout(resolve, 2000));
            await diagStore('after-click');
            console.log('P0P3_KB_FILES after ' + JSON.stringify({
                seedExists: fs.existsSync(VECTOR_FILE()),
                files: fs.existsSync(path.dirname(VECTOR_FILE())) ? fs.readdirSync(path.dirname(VECTOR_FILE())) : [],
            }));

            const corpus = await waitForJson<{
                entries: Array<{ id: string; title: string; sourceBookIds: string[]; disabled?: boolean }>;
            }>(
                CORPUS_FILE(),
                (data) => Array.isArray(data.entries)
                    && data.entries.filter((entry) => entry.sourceBookIds?.includes('canon:验收语料')).length === 3,
            );
            const mine = corpus.entries.filter((entry) => entry.sourceBookIds?.includes('canon:验收语料'));
            console.log('P0P3_CORPUS ' + JSON.stringify(mine.map((entry) => entry.title)));
            await expect(kbPage.locator('.nw-kb-corpus-card').first()).toBeVisible({ timeout: 15_000 });

            const toggleTarget = mine[0];
            const toggleCard = kbPage.locator('.nw-kb-corpus-card').filter({ hasText: toggleTarget.title }).first();
            await expect(toggleCard).toBeVisible({ timeout: 15_000 });
            step('toggle-corpus-entry');
            await toggleCard.locator('.nw-kb-corpus-toggle').click({ timeout: 10_000 });
            await waitForJson<{ entries: Array<{ id: string; disabled?: boolean }> }>(
                CORPUS_FILE(),
                (data) => Array.isArray(data.entries)
                    && data.entries.some((entry) => entry.id === toggleTarget.id && entry.disabled === true),
            );
            await expect(toggleCard).toHaveClass(/is-disabled/, { timeout: 15_000 });
            await kbPage.screenshot({ path: path.join(shots, 'C-knowledge-corpus.png') });

            // ---------- P2 闭环：人工编辑（标题改写并落盘） ----------
            step('edit-corpus-entry');
            const editTarget = mine.find((entry) => entry.title === '双线并行');
            expect(editTarget).toBeTruthy();
            const editCard = kbPage.locator('.nw-kb-corpus-card').filter({ hasText: '双线并行' }).first();
            await editCard.locator('.nw-kb-corpus-edit').click({ timeout: 10_000 });
            const editPage = await findPageWith(kbPage, '.nw-corpus-edit-modal');
            const editModal = editPage.locator('.nw-corpus-edit-modal').first();
            await expect(editModal).toBeVisible({ timeout: 15_000 });
            const editedTitle = '双线并行（人工改）';
            await editModal.locator('input[type="text"]').first().fill(editedTitle, { timeout: 10_000 });
            await editModal.locator('button').filter({ hasText: '保存' }).first().click({ timeout: 10_000 });
            await expect(editModal).toBeHidden({ timeout: 15_000 });
            const editedCorpus = await waitForJson<{
                entries: Array<{ id: string; title: string; summary: string }>;
            }>(
                CORPUS_FILE(),
                (data) => Array.isArray(data.entries)
                    && data.entries.some((entry) => entry.id === editTarget!.id && entry.title === editedTitle),
            );
            const editedEntry = editedCorpus.entries.find((entry) => entry.id === editTarget!.id)!;
            console.log('P0P3_CORPUS_EDIT ' + JSON.stringify({ id: editedEntry.id, title: editedEntry.title }));
            await expect(kbPage.locator('.nw-kb-corpus-card').filter({ hasText: editedTitle }).first())
                .toBeVisible({ timeout: 15_000 });

            // ---------- P2 闭环：多选合并（两条并成一条，来源与摘要都保留） ----------
            step('merge-corpus-entry');
            const mergeTarget = mine.find((entry) => entry.title === '玉佩裂纹');
            expect(mergeTarget).toBeTruthy();
            for (const title of ['玉佩裂纹', editedTitle]) {
                await kbPage.locator('.nw-kb-corpus-card').filter({ hasText: title })
                    .first().locator('.nw-kb-corpus-select').click({ timeout: 10_000 });
            }
            const mergeBtn = kbPage.locator('.nw-kb-corpus-merge').first();
            await expect(mergeBtn).toBeEnabled({ timeout: 10_000 });
            await mergeBtn.click({ timeout: 10_000 });
            const mergedCorpus = await waitForJson<{
                entries: Array<{ id: string; title: string; summary: string; sourceBookIds: string[]; sourceVectorIds: string[] }>;
            }>(
                CORPUS_FILE(),
                (data) => Array.isArray(data.entries)
                    && data.entries.filter((entry) => entry.sourceBookIds?.includes('canon:验收语料')).length === 2,
            );
            // 合并摘要 = 两条原摘要换行拼接（种子样本：护身符裂纹 / 明暗双线）
            const mergedEntry = mergedCorpus.entries.find((entry) =>
                entry.summary.includes('护身符') && entry.summary.includes('明线追兵'))!;
            expect(mergedEntry).toBeTruthy();
            console.log('P0P3_CORPUS_MERGE ' + JSON.stringify({
                title: mergedEntry.title,
                sourceVectors: mergedEntry.sourceVectorIds.length,
            }));
            await expect(kbPage.locator('.nw-kb-corpus-card')).toHaveCount(2, { timeout: 15_000 });
            await kbPage.screenshot({ path: path.join(shots, 'C2-corpus-edit-merge.png') });

            // ---------- P2 闭环：语料确实能被协同写作右栏召回，停用的条目不出现 ----------
            step('corpus-hits-in-cowrite');
            // 知识库视图抢了活动页签，协同写作的 DOM 被隐藏：先把协同写作页签点回来
            await cwPage.locator('.workspace-tab-header[data-type="novel-writer-co-writing"]')
                .first().click({ timeout: 15_000 });
            await cwPage.locator('textarea.nw-cowrite-editor').first().fill('雨夜追逐，玉佩裂纹，两场互换视角推进。');
            await cwPage.locator('.nw-cowrite-tab-header[data-tab="overview"]').first().click({ timeout: 10_000 });
            await cwPage.locator('.nw-cowrite-tab-header[data-tab="knowledge"]').first().click({ timeout: 10_000 });
            const corpusCards = cwPage.locator('.nw-cowrite-corpus-card');
            await expect(corpusCards.first()).toBeVisible({ timeout: 15_000 });
            const hitTitles = await corpusCards.locator('.nw-cowrite-corpus-card-title').allTextContents();
            console.log('P0P3_CORPUS_HITS ' + JSON.stringify(hitTitles));
            expect(hitTitles.join('\n')).not.toContain(toggleTarget.title);
            await cwPage.screenshot({ path: path.join(shots, 'E-cowrite-corpus-hits.png') });

            console.log('P0P3_SHOTS ' + shots);
        } finally {
            await session.close().catch(() => undefined);
            const projectDir = path.join(DEV_VAULT, projectId);
            if (fs.existsSync(projectDir)) fs.rmSync(projectDir, { recursive: true, force: true });
            if (fs.existsSync(VECTOR_FILE())) fs.rmSync(VECTOR_FILE(), { force: true });
            // 还原语料索引（没有备份就删掉本次新建的）
            if (corpusBackup) {
                fs.mkdirSync(path.dirname(CORPUS_FILE()), { recursive: true });
                fs.writeFileSync(CORPUS_FILE(), corpusBackup);
            } else if (fs.existsSync(CORPUS_FILE())) {
                fs.rmSync(CORPUS_FILE(), { force: true });
            }
        }
    });
});
