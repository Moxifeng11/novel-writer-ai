/**
 * distill-e2e-probe.mjs — T9 蒸馏回流端到端探针（开发 vault，真实插件运行时）
 *
 * 验证链路：
 *   机器侧车（模拟 auto 产物）→ 命令「应用蒸馏回流」→
 *   剧情记忆摘要受管块 → ctxManager.gatherChapterDigests（下一章提示词数据源）
 *   + 相邻章大纲摘要/信息规划的受管块补写
 *
 * 为什么单独跑：需要启动独立 Obsidian 实例（playwright CDP + 临时 user-data-dir），
 * 不进 preflight；不消耗 AI token（侧车由本探针写入，auto 模型调用由单测/check:func 覆盖）。
 *
 * 用法：
 *   node scripts/distill-e2e-probe.mjs
 *   node scripts/distill-e2e-probe.mjs --keep-open
 *
 * 退出码：0 全通过 / 1 有断言失败 / 2 环境失败（Obsidian/Playwright 不可用）
 */
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

const FLAG_VAULT = (process.argv.find((a) => a.startsWith('--vault=')) || '').slice('--vault='.length);
const VAULT = FLAG_VAULT || process.env.NW_DEV_VAULT || '';
if (!VAULT) {
    console.error('缺少目标 vault：用 --vault=<路径> 或 NW_DEV_VAULT 显式指定（会向该库写入测试侧车/摘要/步骤受管块）。');
    console.error('例：node scripts/distill-e2e-probe.mjs --vault=D:/小说工坊/小说工坊');
    process.exit(2);
}
const EXE = process.env.NW_OBSIDIAN || 'C:/Users/admin/AppData/Local/Programs/Obsidian/Obsidian.exe';
const KEEP_OPEN = process.argv.includes('--keep-open');
const PROJECT = '示例项目';
const CHAPTER = 3;
const VOLUME = 1;
const BODY = `${PROJECT}/03-大纲与章节/正文/第${VOLUME}卷/第${CHAPTER}章_正文.md`;
const SIDECAR = `${PROJECT}/03-大纲与章节/正文/第${VOLUME}卷/第${CHAPTER}章_正文.蒸馏回流.json`;
const STEP_ROOT = `${PROJECT}/03-大纲与章节/步骤结果/第${VOLUME}卷`;
const CHECKS = [];
const UI_SHOT_DIR = 'tmp/ui-review-shots';
fs.mkdirSync(UI_SHOT_DIR, { recursive: true });

function check(name, ok, detail = '') {
    CHECKS.push({ name, ok: Boolean(ok), detail });
    console.log(`${ok ? '✅' : '❌'} ${name}${detail ? ` — ${detail}` : ''}`);
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 模拟 auto 蒸馏产物（与 StepResultSaver 写出的侧车同构） */
function makeV2Record() {
    const rawProtocol = [
        `SC|1|山门|1|林昭|清晨`,
        '- 林昭拒绝缴械，守门老道士放行',
        'EL|林昭在山门拒绝缴械，章末仍在山门。|无|从犹豫转为坚定|无|伤势/疲劳:右手擦伤;随身物品:断剑;位置:山门|老道士：守门人',
        'PI|林昭|断剑|获得|1|随身携带',
        'CR|林昭|老道士|师徒|老道士收她为徒',
        'OL|悬念|老道士为何说她来早了|林昭|15|18|高',
        'DT|公元-2-4-17|公元-2-4-17|清晨|清晨|对话|高|山门对峙|清晨山门',
        '[蒸馏完毕]',
    ].join('\n');
    return {
        version: 2,
        chapterName: `第${CHAPTER}章`,
        chapterNum: CHAPTER,
        volume: VOLUME,
        savedAt: new Date().toISOString(),
        lines: [],
        rawProtocol,
        validation: { errors: [], warnings: [] },
    };
}

function makeRecord() {
    return {
        version: 1,
        chapterName: `第${CHAPTER}章`,
        chapterNum: CHAPTER,
        volume: VOLUME,
        savedAt: new Date().toISOString(),
        lines: [
            { kind: 'C', fields: [`第${CHAPTER}章 E2E`, '林昭在山门拒绝缴械', '断剑在山门外被人捡走', '清晨山门贴着封山告示', '这把剑不该在你手里'] },
            { kind: 'EL', fields: ['林昭拒缴断剑后获准进山'] },
            { kind: 'T', fields: ['公元-2-4-17', '公元-2-4-17', '正常'] },
            { kind: 'PH', fields: ['断剑在山门外被人捡走'] },
            { kind: 'OP', fields: ['清晨山门贴着封山告示'] },
        ],
        validation: { errors: [], warnings: [] },
    };
}

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nw-distill-e2e-'));
const vaultId = crypto.randomBytes(8).toString('hex');
fs.writeFileSync(path.join(userData, 'obsidian.json'), JSON.stringify({
    vaults: { [vaultId]: { path: VAULT, ts: Date.now(), open: true } },
    cli: true,
    frame: 'custom',
}));
fs.writeFileSync(path.join(userData, `${vaultId}.json`), '{}');

const port = 9800 + Math.floor(Math.random() * 90);
const child = spawn(EXE, [
    `--user-data-dir=${userData}`,
    `--remote-debugging-port=${port}`,
    VAULT,
], { stdio: 'ignore' });

let browser = null;
try {
    let ready = false;
    for (let i = 0; i < 100 && !ready; i++) {
        await sleep(500);
        try {
            ready = (await fetch(`http://127.0.0.1:${port}/json/version`)).ok;
        } catch {
            ready = false;
        }
    }
    if (!ready) {
        console.error('❌ Obsidian CDP 未就绪');
        process.exit(2);
    }

    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    const context = browser.contexts()[0];
    let page = null;
    for (let i = 0; i < 60 && !page; i++) {
        page = context.pages().find((item) => item.url().includes('index.html')) || context.pages()[0] || null;
        if (!page) await sleep(400);
    }
    if (!page) {
        console.error('❌ 未找到 Obsidian 页面');
        process.exit(2);
    }
    await page.waitForFunction(() => Boolean(window.app), { timeout: 60000 });
    await sleep(1200);

    // 信任仓库作者弹窗（首次启动）
    const trust = page.locator('.modal button', { hasText: '信任仓库作者' });
    if (await trust.count() > 0) await trust.first().click();

    await page.waitForFunction(
        () => Boolean(window.app.plugins.plugins['novel-writer-ai']),
        { timeout: 60000 },
    );

    const result = await page.evaluate(async ({ project, chapter, volume, bodyPath, sidecarPath, stepRoot, record, v2Record }) => {
        const app = window.app;
        const plugin = app.plugins.plugins['novel-writer-ai'];
        if (!plugin) throw new Error('插件未加载');
        if (!app.plugins.enabledPlugins.has('novel-writer-ai')) {
            await app.plugins.enablePlugin('novel-writer-ai');
        }

        const ensureFolder = async (folder) => {
            if (!app.vault.getAbstractFileByPath(folder)) {
                await app.vault.createFolder(folder).catch(() => undefined);
            }
        };
        const ensureFile = async (filePath, content) => {
            const existing = app.vault.getAbstractFileByPath(filePath);
            if (existing) return false;
            await app.vault.create(filePath, content);
            return true;
        };

        const bodyFile = app.vault.getAbstractFileByPath(bodyPath);
        if (!bodyFile) throw new Error(`正文不存在: ${bodyPath}`);

        await app.vault.adapter.write(sidecarPath, JSON.stringify(record, null, 2));
        await app.workspace.getLeaf(false).openFile(bodyFile);
        await new Promise((resolve) => setTimeout(resolve, 500));
        if (app.workspace.getActiveFile()?.path !== bodyPath) {
            throw new Error(`正文未成为活动文件: ${app.workspace.getActiveFile()?.path || '无'}`);
        }

        // 预先准备相邻章步骤文件（存在则不覆盖）
        await ensureFolder(`${stepRoot}/第${chapter - 1}章`);
        await ensureFolder(`${stepRoot}/第${chapter + 1}章`);
        await ensureFile(`${stepRoot}/第${chapter - 1}章/第${chapter - 1}章_大纲摘要.md`, `# 第${chapter - 1}章 大纲摘要\n\n- **结尾钩子**：旧钩子\n`);
        await ensureFile(`${stepRoot}/第${chapter - 1}章/第${chapter - 1}章_信息规划.md`, `# 第${chapter - 1}章 信息规划\n\n## 章末钩子\n- 钩子内容：旧内容\n`);
        await ensureFile(`${stepRoot}/第${chapter + 1}章/第${chapter + 1}章_大纲摘要.md`, `# 第${chapter + 1}章 大纲摘要\n\n## 结尾钩子\n- 钩子内容：待定\n`);
        // 地图视图需要地点卡：准备一张「山门」根地点
        await ensureFolder(`${project}/01-世界架构/地点`);
        await ensureFile(`${project}/01-世界架构/地点/山门.md`, [
            '---',
            '名称: 山门',
            '类型: 城市',
            '所在世界/区域: ""',
            '重要程度: 高',
            '描述: 山门与外界的分界',
            '---',
            '',
            '# 山门',
        ].join('\n'));

        // Obsidian 注册的命令 id 自动带插件前缀（manifest.id + ':'）
        const commandId = 'novel-writer-ai:novel-writer-apply-distill-backflow';
        for (let i = 0; i < 50 && !app.commands.commands[commandId]; i++) {
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
        const executed = app.commands.executeCommandById(commandId);
        await new Promise((resolve) => setTimeout(resolve, 1500));

        const digests = app.vault.getMarkdownFiles()
            .filter((file) => file.path.includes('04-项目总控/剧情记忆/') && file.name.startsWith(`第${chapter}章`));
        const digestPath = digests[0]?.path || '';
        const digestText = digestPath ? await app.vault.read(app.vault.getAbstractFileByPath(digestPath)) : '';

        const promptData = await plugin.ctxManager.gatherChapterDigests(project, `第${chapter + 1}章`);
        const chapterDigest = (promptData?.chapter_digests || []).find((item) => item.chapterNum === chapter) || null;

        const outlinePrev = await app.vault.adapter.read(`${stepRoot}/第${chapter - 1}章/第${chapter - 1}章_大纲摘要.md`);
        const planPrev = await app.vault.adapter.read(`${stepRoot}/第${chapter - 1}章/第${chapter - 1}章_信息规划.md`);
        const outlineNext = await app.vault.adapter.read(`${stepRoot}/第${chapter + 1}章/第${chapter + 1}章_大纲摘要.md`);

        // ── 协议 v2：侧车 → 一键应用 → 摘要 + 人物/承诺/时间线回写 ──
        await app.vault.adapter.write(sidecarPath, JSON.stringify(v2Record, null, 2));
        await app.workspace.getLeaf(false).openFile(bodyFile);
        await new Promise((resolve) => setTimeout(resolve, 400));
        const executedV2 = app.commands.executeCommandById(commandId);
        await new Promise((resolve) => setTimeout(resolve, 2000));
        const digestV2 = await app.vault.read(app.vault.getAbstractFileByPath(digestPath));
        const characterPath = `${project}/01-世界架构/人物/林昭.md`;
        const characterText = await app.vault.adapter.read(characterPath);
        const promisePath = `${project}/02-时间线与伏笔/承诺账本.md`;
        const timelinePath = `${project}/02-时间线与伏笔/时间线看板.md`;
        const promiseText = await app.vault.adapter.exists(promisePath) ? await app.vault.adapter.read(promisePath) : '';
        const timelineText = await app.vault.adapter.exists(timelinePath) ? await app.vault.adapter.read(timelinePath) : '';
        const relationshipPath = `${project}/01-世界架构/关系状态.md`;
        const relationshipText = await app.vault.adapter.exists(relationshipPath) ? await app.vault.adapter.read(relationshipPath) : '';
        const visitPath = `${project}/04-项目总控/剧情记忆/场景到访.json`;
        const visitText = await app.vault.adapter.exists(visitPath) ? await app.vault.adapter.read(visitPath) : '';

        // 项目体检的时间轴链区块（真实 UI 渲染）
        const ledgerPath = `${project}/04-项目总控/剧情记忆/时间轴链.json`;
        await app.vault.adapter.write(ledgerPath, JSON.stringify({
            version: 1,
            entries: [
                { chapter: 1, chapterName: '第1章', start: '公元-2-4-15', end: '公元-2-4-16', isFlashback: false, updatedAt: '2026-11-29T00:00:00.000Z' },
                { chapter: 2, chapterName: '第2章', start: '公元-2-4-14', end: '公元-2-4-15', isFlashback: false, updatedAt: '2026-11-29T00:00:01.000Z' },
            ],
        }, null, 2));
        plugin.openProjectHealth(project);
        await new Promise((resolve) => setTimeout(resolve, 1200));

        return {
            executed: Boolean(executed),
            digestPath,
            hasBlock: digestText.includes('NW-DISTILL:START'),
            digestSummary: (digestText.match(/^- 章节摘要：(.*)$/m) || [])[1] || '',
            digestHook: (digestText.match(/^- 章尾悬念：(.*)$/m) || [])[1] || '',
            promptSummary: chapterDigest?.distillSummary || '',
            promptHook: chapterDigest?.distillHook || '',
            outlinePrev,
            planPrev,
            outlineNext,
            executedV2: Boolean(executedV2),
            digestV2,
            characterText,
            promiseText,
            timelineText,
            relationshipText,
            visitText,
        };
    }, {
        project: PROJECT,
        chapter: CHAPTER,
        volume: VOLUME,
        bodyPath: BODY,
        sidecarPath: SIDECAR,
        stepRoot: STEP_ROOT,
        record: makeRecord(),
        v2Record: makeV2Record(),
    });

    check('命令已执行', result.executed);
    check('摘要受管块已写入', result.hasBlock, result.digestPath);
    check('摘要字段正确', result.digestSummary.includes('林昭') && result.digestHook.includes('断剑'),
        `${result.digestSummary} / ${result.digestHook}`);
    check('下一章提示词数据含蒸馏摘要', result.promptSummary.includes('林昭'),
        result.promptSummary || '（空）');
    check('下一章提示词数据含章尾悬念', result.promptHook.includes('断剑'),
        result.promptHook || '（空）');
    check('上一章大纲摘要回填章尾悬念', result.outlinePrev.includes('- 章尾悬念：断剑在山门外被人捡走'));
    check('上一章信息规划回填章末钩子', result.planPrev.includes('- 章末钩子：断剑在山门外被人捡走'));
    check('下一章大纲摘要回填章首承接', result.outlineNext.includes('- 章首承接：清晨山门贴着封山告示'));
    check('协议 v2 命令已执行', result.executedV2);
    check('协议 v2 摘要受管块', result.digestV2.includes('云笔协议 v2') && result.digestV2.includes('林昭在山门拒绝缴械'));
    check('协议 v2 人物连续性回写', result.characterText.includes('右手擦伤（第3章）') && result.characterText.includes('断剑（第3章 获得）'));
    check('协议 v2 承诺账本回写', result.promiseText.includes('老道士为何说她来早了'));
    check('协议 v2 时间线回写', result.timelineText.includes('山门对峙'));
    check('协议 v2 关系状态直接回写', result.relationshipText.includes('林昭 ↔ 老道士'));
    check('协议 v2 场景到访回写', result.visitText.includes('山门') && result.visitText.includes('第3章'));
    // 体检弹窗可能落在第二个 Obsidian 窗口：跨 page 收集文本
    let healthText = '';
    for (const candidate of context.pages()) {
        try {
            const locator = candidate.locator('.nw-project-health');
            if (await locator.count() > 0) {
                healthText += await locator.first().innerText();
            }
        } catch {
            // 页面已关闭/不可访问：跳过
        }
    }
    check('体检 UI 显示时间轴链区块', healthText.includes('时间轴链'), `文本 ${healthText.length} 字`);
    check('体检 UI 显示跨章倒退问题', healthText.includes('第2章起始时间早于第1章结束'));
    for (const candidate of context.pages()) {
        await candidate.evaluate(() => document.querySelector('.modal-close-button')?.click()).catch(() => undefined);
    }

    // 世界地图：地点层级 + SC 到访徽标 + 大纲计划到访 + 网络布局
    await page.evaluate(async ({ scenePath, content }) => {
        window.activeWindow = window;
        window.activeDocument = document;
        const dir = scenePath.slice(0, scenePath.lastIndexOf('/'));
        try { await window.app.vault.adapter.mkdir(dir); } catch { /* 目录已存在 */ }
        const existing = window.app.vault.getAbstractFileByPath(scenePath);
        if (existing) await window.app.vault.modify(existing, content);
        else await window.app.vault.create(scenePath, content);
        window.app.commands.executeCommandById('novel-writer-ai:novel-writer-world-map');
    }, {
        scenePath: `${STEP_ROOT}/第1章/第1章_Scene展开.md`,
        content: '## 场景1：山门\nlocation: [[山门]]\ncharacters: 林昭、老道士\nobjective: 入门\n',
    });
    await sleep(1500);
    let mapText = '';
    for (const candidate of context.pages()) {
        try {
            const locator = candidate.locator('.nw-world-map');
            if (await locator.count() > 0) mapText += await locator.first().innerText();
        } catch {
            // 页面已关闭：跳过
        }
    }
    check('世界地图 UI 显示地点层级', mapText.includes('地点层级') || mapText.includes('山门'), `文本 ${mapText.length} 字`);
    check('世界地图 UI 显示到访', mapText.includes('到访'));
    check('世界地图 UI 显示 AI 生图入口', mapText.includes('AI 生成地图图片'));

    // 大纲计划到访：Scene展开 → 场景到访.json（outline/planned）
    const plannedVisitText = await page.evaluate(async (p) => {
        try { return await window.app.vault.adapter.read(p); } catch { return ''; }
    }, `${PROJECT}/04-项目总控/剧情记忆/场景到访.json`);
    check('地图计划到访已从 Scene展开 生成',
        plannedVisitText.includes('"source": "outline"') && plannedVisitText.includes('"status": "planned"') && plannedVisitText.includes('山门'),
        plannedVisitText.slice(0, 120));

    // 网络布局：层级/网络切换 + SVG 节点
    let graphInfo = { svg: 0, nodes: 0, viewChars: 0 };
    let networkClicked = false;
    for (const candidate of context.pages()) {
        try {
            const btn = candidate.locator('.nw-world-map-layout-btn').filter({ hasText: '网络' });
            if (await btn.count() === 0) continue;
            await btn.first().click();
            await sleep(400);
            graphInfo = await candidate.evaluate(() => ({
                svg: document.querySelectorAll('.nw-world-map-view svg').length,
                nodes: document.querySelectorAll('.nw-world-map-view circle').length,
                viewChars: document.querySelector('.nw-world-map-view')?.innerHTML.length ?? 0,
            }));
            networkClicked = true;
            break;
        } catch {
            // 页面已关闭：尝试下一个
        }
    }
    check('世界地图可切换网络布局', networkClicked && graphInfo.svg > 0 && graphInfo.nodes > 0,
        `svg=${graphInfo.svg} nodes=${graphInfo.nodes} view=${graphInfo.viewChars ?? 0}B`);

    // 节点拖动：圆心坐标与 viewBox 内位置应实际改变
    const circle = page.locator('.nw-world-map-graph-node circle').first();
    let dragMoved = false;
    if (await circle.count() > 0) {
        const before = await circle.evaluate((el) => ({ x: Number(el.getAttribute('cx')), y: Number(el.getAttribute('cy')) }));
        const box = await circle.boundingBox();
        if (box) {
            await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
            await page.mouse.down();
            await page.mouse.move(box.x + box.width / 2 + 64, box.y + box.height / 2 + 42, { steps: 8 });
            await page.mouse.up();
            await sleep(250);
            const after = await circle.evaluate((el) => ({ x: Number(el.getAttribute('cx')), y: Number(el.getAttribute('cy')) }));
            dragMoved = Math.abs(after.x - before.x) > 1 || Math.abs(after.y - before.y) > 1;
        }
    }
    check('世界地图节点可拖动', dragMoved);
    await page.screenshot({ path: `${UI_SHOT_DIR}/e2e-world-map.png` }).catch(() => undefined);
    for (const candidate of context.pages()) {
        await candidate.evaluate(() => document.querySelector('.modal-close-button')?.click()).catch(() => undefined);
    }

    // 开书探讨：11 步弹窗 + 答案写入设定库受管块
    await page.evaluate(() => {
        window.activeWindow = window;
        window.activeDocument = document;
        window.app.commands.executeCommandById('novel-writer-ai:novel-writer-opening-explore');
    });
    await sleep(1000);
    let exploreText = '';
    for (const candidate of context.pages()) {
        try {
            const locator = candidate.locator('.nw-opening-explore');
            if (await locator.count() > 0) exploreText += await locator.first().innerText();
        } catch {
            // 页面已关闭：跳过
        }
    }
    check('开书探讨 UI 显示 11 步', exploreText.includes('开篇钩子') && exploreText.includes('世界观'),
        `文本 ${exploreText.length} 字`);
    let exploreFilled = false;
    for (const candidate of context.pages()) {
        try {
            const input = candidate.locator('.nw-opening-explore-input');
            if (await input.count() === 0) continue;
            await input.first().fill('E2E 开篇钩子');
            await candidate.locator('.nw-opening-explore-actions button').filter({ hasText: '保存' }).first().click();
            exploreFilled = true;
            break;
        } catch {
            // 页面已关闭：尝试下一个
        }
    }
    await sleep(800);
    const settingLibText = await page.evaluate(async (p) => {
        try { return await window.app.vault.adapter.read(p); } catch { return ''; }
    }, `${PROJECT}/01-世界架构/设定库.md`);
    check('开书探讨答案写入设定库受管块', exploreFilled && settingLibText.includes('NW-EXPLORE:hook:START') && settingLibText.includes('E2E 开篇钩子'),
        settingLibText.includes('NW-EXPLORE') ? '含 NW-EXPLORE 标记' : '设定库未写入');
    await page.screenshot({ path: `${UI_SHOT_DIR}/e2e-opening-explore.png` }).catch(() => undefined);
    for (const candidate of context.pages()) {
        await candidate.evaluate(() => document.querySelector('.modal-close-button')?.click()).catch(() => undefined);
    }

    // 待确认正文：.pending 扫描 + 弃用
    const pendingPath = `${PROJECT}/03-大纲与章节/正文/第${VOLUME}卷/.pending/第9章_正文.md`;
    await page.evaluate(async (p) => {
        const dir = p.slice(0, p.lastIndexOf('/'));
        try { await window.app.vault.adapter.mkdir(dir); } catch { /* 目录已存在 */ }
        await window.app.vault.adapter.write(p, '# 第9章\n\n待确认测试正文');
    }, pendingPath);
    await page.evaluate(() => {
        window.activeWindow = window;
        window.activeDocument = document;
        window.app.commands.executeCommandById('novel-writer-ai:novel-writer-pending-bodies');
    });
    await sleep(1000);
    let pendingText = '';
    for (const candidate of context.pages()) {
        try {
            const locator = candidate.locator('.nw-pending-bodies');
            if (await locator.count() > 0) pendingText += await locator.first().innerText();
        } catch {
            // 页面已关闭：跳过
        }
    }
    check('待确认正文 UI 列出 .pending', pendingText.includes('第9章'), pendingText.slice(0, 80));
    await page.screenshot({ path: `${UI_SHOT_DIR}/e2e-pending-bodies.png` }).catch(() => undefined);
    let discarded = false;
    for (const candidate of context.pages()) {
        try {
            const btn = candidate.locator('.nw-pending-bodies-actions button').filter({ hasText: '弃用' });
            if (await btn.count() === 0) continue;
            await btn.first().click();
            discarded = true;
            break;
        } catch {
            // 页面已关闭：尝试下一个
        }
    }
    await sleep(600);
    const pendingGone = await page.evaluate(async (p) => !(await window.app.vault.adapter.exists(p)), pendingPath);
    check('待确认正文可弃用并删除 .pending', discarded && pendingGone,
        discarded ? (pendingGone ? '文件已删除' : '文件仍在') : '未找到弃用按钮');
    for (const candidate of context.pages()) {
        await candidate.evaluate(() => document.querySelector('.modal-close-button')?.click()).catch(() => undefined);
    }

    const failed = CHECKS.filter((item) => !item.ok);
    console.log(`\n合计：${CHECKS.length} 项 / 通过 ${CHECKS.length - failed.length} / 失败 ${failed.length}`);
    if (failed.length > 0) {
        console.error('失败项：', failed.map((item) => item.name).join('、'));
        process.exitCode = 1;
    }
} catch (error) {
    console.error('❌ E2E 探针异常:', error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
} finally {
    if (!KEEP_OPEN) {
        try { if (browser) await browser.close(); } catch { /* ignore */ }
        try { child.kill(); } catch { /* ignore */ }
    }
}
