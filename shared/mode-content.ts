/**
 * mode-content.ts — 短篇 / 剧本独立内容结构与单元文件
 *
 * 长篇继续使用 `03-大纲与章节`；短篇使用 `短篇创作/`，剧本使用 `剧本创作/`。
 * 本模块只提供路径、目录初始化、单元骨架与扫描，不依赖长篇步骤/章节状态。
 */
import type { App, DataAdapter } from 'obsidian';
import { TFile } from 'obsidian';
import type { CreationMode } from './creation-mode';
import { resolveProjectRoot } from '@/shared/project-root';
import { writeVaultText } from './file-system-port';
import { isWrittenOrSettledStatus } from './chapter-status';

/**
 * 短篇内容根目录。
 */
export const SHORT_CONTENT_ROOT = '短篇创作';
/**
 * 剧本内容根目录。
 */
export const SCRIPT_CONTENT_ROOT = '剧本创作';

/**
 * 短篇目录结构。
 */
export const SHORT_DIRS = {
    storyCore: '01-故事核',
    outline: '02-分节大纲',
    body: '03-正文',
    review: '04-质检',
    export: '05-导出',
} as const;

/**
 * 剧本目录结构。
 */
export const SCRIPT_DIRS = {
    bible: '01-人物与场景',
    outline: '02-分集大纲',
    body: '03-剧本',
    storyboard: '04-分镜',
    review: '05-质检',
    export: '06-导出',
} as const;

/**
 * 模式单元信息。
 */
export interface ModeUnitInfo {
    unitName: string;
    number: number;
    title: string;
    status: string;
    words: number;
    file: TFile;
    legacy: boolean;
}

/**
 * 模式内容根目录名。
 *
 * @param mode - 模式
 * @returns 目录名
 */
export function modeContentRoot(mode: CreationMode): string {
    if (mode === 'short') return SHORT_CONTENT_ROOT;
    if (mode === 'script') return SCRIPT_CONTENT_ROOT;
    return '03-大纲与章节';
}

/**
 * 模式内容目录。
 * @param project - 项目（路径或对象）
 * @param mode - 模式
 * @returns 文本结果
 */
export function modeContentDir(project: string, mode: CreationMode): string {
    return `${resolveProjectRoot(project)}/${modeContentRoot(mode)}`;
}

/**
 * 模式正文目录。
 * @param project - 项目（路径或对象）
 * @param mode - 模式
 * @returns 文本结果
 */
export function modeBodyDir(project: string, mode: CreationMode): string {
    if (mode === 'short') return `${project}/${SHORT_CONTENT_ROOT}/${SHORT_DIRS.body}`;
    if (mode === 'script') return `${project}/${SCRIPT_CONTENT_ROOT}/${SCRIPT_DIRS.body}`;
    return `${project}/03-大纲与章节/正文`;
}

/**
 * 模式单元单位名（章/节/集）。
 *
 * @param mode - 模式
 * @returns 单位名
 */
export function modeUnitLabel(mode: CreationMode): string {
    return mode === 'short' ? '节' : mode === 'script' ? '集' : '章';
}

/**
 * 单元文件名。
 *
 * @param mode - 模式
 * @param number - 数值
 * @returns 文件名
 */
export function modeUnitFileName(mode: CreationMode, number: number): string {
    const n = String(number).padStart(2, '0');
    return mode === 'short' ? `第${n}节.md` : mode === 'script' ? `第${n}集.md` : `第${n}章_正文.md`;
}

/**
 * 单元展示名。
 *
 * @param number - 数值
 * @param mode - 模式
 * @returns 展示名
 */
export function modeUnitDisplay(number: number, mode: CreationMode): string {
    return `第${number}${modeUnitLabel(mode)}`;
}

/**
 * 短篇 / 剧本的结构文档种类。
 *
 * 与 `CreationFlowDocFacts` 的键一一对应；新增种类时改这张表即可，
 * 路径与「哪些文档决定阶段完成」都从 `MODE_DOC_SPECS` 派生（审计 B9 / C 清单 #11）。
 */
export type ModeDocKind = 'storyCore' | 'outline' | 'bible' | 'storyboard';

/**
 * 结构文档规格：目录 + 文件名。
 */
export interface ModeDocSpec {
    /** 文档种类 */
    kind: ModeDocKind;
    /** 相对项目根的目录 */
    dir: string;
    /** 文件名 */
    file: string;
}

/**
 * 短篇 / 剧本结构文档的**单一真源**。
 *
 * 审计 B9（C 清单 #11）之前，同一份「模式 → 文档路径」知识散在两处：
 * 本文件的 if 链，以及 `ui/full-writer/creation-flow-state.ts` 里手写的
 * kinds 三元组；任一侧改名就静默判定「阶段未完成」。现在两边都读这张表。
 */
export const MODE_DOC_SPECS = {
    short: [
        { kind: 'storyCore', dir: `${SHORT_CONTENT_ROOT}/${SHORT_DIRS.storyCore}`, file: '故事核.md' },
        { kind: 'outline', dir: `${SHORT_CONTENT_ROOT}/${SHORT_DIRS.outline}`, file: '分节大纲.md' },
    ],
    script: [
        { kind: 'bible', dir: `${SCRIPT_CONTENT_ROOT}/${SCRIPT_DIRS.bible}`, file: '场景圣经.md' },
        { kind: 'outline', dir: `${SCRIPT_CONTENT_ROOT}/${SCRIPT_DIRS.outline}`, file: '分集大纲.md' },
        { kind: 'storyboard', dir: `${SCRIPT_CONTENT_ROOT}/${SCRIPT_DIRS.storyboard}`, file: '分镜表.md' },
    ],
} as const satisfies Record<'short' | 'script', readonly ModeDocSpec[]>;

/**
 * 某模式下决定阶段完成的文档种类（顺序即创建顺序）。
 *
 * 长篇没有这类文档，返回空数组（调用方不必再写 mode === 'long' 分支）。
 * @param mode - 创作模式
 * @returns 文档种类列表
 */
export function modeDocKinds(mode: CreationMode): readonly ModeDocKind[] {
    if (mode === 'long') return [];
    return MODE_DOC_SPECS[mode].map(spec => spec.kind);
}

/**
 * 结构文档路径。
 *
 * 未知组合（如长篇传入 outline）回落到该模式的 outline 文档，保持历史行为。
 * @param project - 项目（路径或对象）
 * @param mode - 模式
 * @param doc - 文档
 * @returns 文本结果
 */
export function modeDocPath(project: string, mode: CreationMode, doc: ModeDocKind): string {
    const specs = MODE_DOC_SPECS[mode === 'long' ? 'script' : mode];
    const spec = specs.find(item => item.kind === doc) ?? specs.find(item => item.kind === 'outline');
    if (!spec) throw new Error(`modeDocPath: ${mode} 模式没有 outline 文档规格`);
    return `${project}/${spec.dir}/${spec.file}`;
}

/**
 * 短篇单元骨架。
 *
 * @param number - 数值
 * @returns Markdown
 */
export function buildShortUnitSkeleton(number: number): string {
    const name = modeUnitDisplay(number, 'short');
    return `---
tags: [短篇正文]
节: "${name}"
status: pending
word_count: 0
---

# ${name}

## 本节目标
- 核心冲突：
- 信息推进：
- 情绪转折：
- 结尾钩子：

正文：
`;
}

/**
 * 剧本单元骨架。
 *
 * @param number - 数值
 * @returns Markdown
 */
export function buildScriptUnitSkeleton(number: number): string {
    const name = modeUnitDisplay(number, 'script');
    return `---
tags: [剧本]
集: "${name}"
status: pending
word_count: 0
---

# ${name}

## 基本信息
- 单集时长：
- 本集核心冲突：
- 本集爽点/反转：
- 结尾钩子：

## 场次

### ${number}-1 日/内 场景名
人物：
△动作/画面：

角色：（情绪）对白

（VO/字幕：）
`;
}

const SHORT_STORY_CORE_STARTER = `# 故事核

> 用一句话锁定：谁 + 要什么 + 被谁阻止 + 反转 + 情绪承诺。

## 一句话故事

## 核心冲突

## 情绪承诺

## 3–5 个反转
1.
2.
3.

## 结尾兑现
`;

const SHORT_OUTLINE_STARTER = `# 分节大纲

> 每节写清：目标 / 冲突 / 信息增量 / 情绪变化 / 反转 / 结尾钩子 / 预计字数。

## 第1节
- 目标：
- 冲突：
- 信息增量：
- 情绪变化：
- 反转：
- 结尾钩子：
- 预计字数：
`;

const SCRIPT_SCENE_BIBLE_STARTER = `# 场景圣经

> 主场景控制在 2–4 个，记录空间、光线、道具、环境声与可拍限制。

## 场景一
- 地点：
- 内/外景：
- 日/夜：
- 关键道具：
- 环境声：
- 可拍限制：
`;

const SCRIPT_OUTLINE_STARTER = `# 分集大纲

> 每集写清：核心冲突 / 情绪升级 / 爽点 / 结尾钩子 / 场次 / 预计秒数。

## 第1集
- 核心冲突：
- 情绪升级：
- 爽点/兑现：
- 结尾钩子：
- 场次数：
- 预计秒数：
`;

const SCRIPT_STORYBOARD_STARTER = `# 分镜表

| 镜号 | 景别 | 角度 | 运镜 | 时长 | 画面 | 动作/表演 | 台词/音效 | 转场 | 目的 |
|---|---|---|---|---|---|---|---|---|---|
| E01-S01-SH01 | 中景 | 平视 | 固定 | 2.5s |  |  |  | 切 |  |
`;

/**
 * 模式文档初始内容。
 *
 * @param project - 项目（路径或对象）
 * @param mode - 模式
 * @param doc - 文档
 * @returns Markdown
 */
export function modeDocStarter(project: string, mode: CreationMode, doc: 'storyCore' | 'outline' | 'bible' | 'storyboard'): string {
    if (mode === 'short') {
        if (doc === 'storyCore') return SHORT_STORY_CORE_STARTER.replace('# 故事核', `# ${project} · 故事核`);
        return SHORT_OUTLINE_STARTER.replace('# 分节大纲', `# ${project} · 分节大纲`);
    }
    if (doc === 'bible') return SCRIPT_SCENE_BIBLE_STARTER.replace('# 场景圣经', `# ${project} · 场景圣经`);
    if (doc === 'outline') return SCRIPT_OUTLINE_STARTER.replace('# 分集大纲', `# ${project} · 分集大纲`);
    return SCRIPT_STORYBOARD_STARTER.replace('# 分镜表', `# ${project} · 分镜表`);
}

/**
 * 创建短篇/剧本独立目录与起始文档（不复制长篇模板）
 *
 * @param adapter - 适配器
 * @param project - 项目（路径或对象）
 * @param mode - 模式
 * @param app - 传入时起始文档走 vault 索引写入（生产路径必须传）
 */
export async function ensureModeContentStructure(
    adapter: DataAdapter,
    project: string,
    mode: CreationMode,
    app?: App
): Promise<void> {
    const writeIfMissing = async (path: string, content: string): Promise<void> => {
        if (await adapter.exists(path)) return;
        if (app) {
            await writeVaultText(app, path, content);
            return;
        }
        const dir = path.substring(0, path.lastIndexOf('/'));
        if (!(await adapter.exists(dir))) await adapter.mkdir(dir);
        // write-entry-allow: 无 App 的测试/兼容分支；生产调用方传 app 走 writeVaultText。
        await adapter.write(path, content);
    };

    if (mode === 'short') {
        const root = modeContentDir(project, 'short');
        for (const dir of Object.values(SHORT_DIRS)) {
            const path = `${root}/${dir}`;
            if (!(await adapter.exists(path))) await adapter.mkdir(path);
        }
        await writeIfMissing(modeDocPath(project, 'short', 'storyCore'), modeDocStarter(project, 'short', 'storyCore'));
        await writeIfMissing(modeDocPath(project, 'short', 'outline'), modeDocStarter(project, 'short', 'outline'));
        return;
    }

    if (mode === 'script') {
        const root = modeContentDir(project, 'script');
        for (const dir of Object.values(SCRIPT_DIRS)) {
            const path = `${root}/${dir}`;
            if (!(await adapter.exists(path))) await adapter.mkdir(path);
        }
        await writeIfMissing(modeDocPath(project, 'script', 'bible'), modeDocStarter(project, 'script', 'bible'));
        await writeIfMissing(modeDocPath(project, 'script', 'outline'), modeDocStarter(project, 'script', 'outline'));
        await writeIfMissing(modeDocPath(project, 'script', 'storyboard'), modeDocStarter(project, 'script', 'storyboard'));
    }
}

/**
 * 解析短篇/剧本正文单元路径（唯一口径）。
 *
 * 接受的行内命名变体（与 `listModeUnits` / `isChapterBodyPath` 对齐）：
 * - 规范名：`第03节.md`、`第03集.md`
 * - 带标题：`第3节 开端.md`、`第3节_开端.md`、`第3集 开局.md`
 * - 序号 0：`第0节.md`（序章）
 * - 长篇正文：`…/03-大纲与章节/正文/第1卷/第3章_开端_正文.md`
 *
 * 之所以收敛到这里：Agent `write_chapter`、正文判定、单元扫描此前各写一套正则，
 * 空格分隔/第0节/带标题三种变体在一处被接受、在另一处被拒，表现为
 * 「列表里有这一节，写却写不进去」。
 *
 * @param path - vault 相对路径
 * @param mode - 期望的创作模式
 * @returns 单元号与标题；不匹配返回 null
 * @example
 * parseModeUnitPath('短篇小说/书A/短篇创作/03-正文/第3节 开端.md', 'short');
 * // => { number: 3, title: '开端' }
 */
export function parseModeUnitPath(
    path: string,
    mode: CreationMode,
): { number: number; title: string } | null {
    const normalized = String(path || '').replace(/\\/g, '/');
    if (mode === 'long') {
        const long = normalized.match(/\/03-大纲与章节\/正文\/[^/]+\/第(\d+)章(?:[\s_]([^/]+))?_正文\.md$/);
        if (!long) return null;
        return { number: parseInt(long[1], 10), title: (long[2] || '').trim() };
    }
    const unit = mode === 'short' ? '节' : '集';
    const pattern = new RegExp(`/03-${mode === 'short' ? '正文' : '剧本'}/第(\\d+)${unit}(?:[\\s_]([^/]+))?.md$`);
    const match = normalized.match(pattern);
    if (!match) return null;
    const number = parseInt(match[1], 10);
    if (!Number.isFinite(number)) return null;
    return { number, title: (match[2] || '').trim() };
}

/**
 * 从正文路径解析卷号与章号（长篇）。
 *
 * 为什么放这里：路径里的「第N卷/第N章」属于**单元身份**，其解析必须走唯一真源
 * （`check:format-contracts` 会把其它文件里的自写章/节/集正则判为绕行）。
 *
 * @param path - 正文或步骤目录路径（如 `.../正文/第1卷/第3章_开端_正文.md`）
 * @returns 卷号与章号；解析失败返回 null
 * @example
 * ```ts
 * parseBodyPathVolume('长篇小说/书/03-大纲与章节/正文/第1卷/第3章_开端_正文.md');
 * // => { volume: 1, chapter: 3 }
 * ```
 */
export function parseBodyPathVolume(path: string): { volume: number; chapter: number } | null {
    const normalized = String(path || '').replace(/\\/g, '/');
    const match = normalized.match(/第(\d+)卷\/(?:第(\d+)章)?/);
    if (!match) return null;
    const volume = parseInt(match[1], 10);
    const chapter = match[2] ? parseInt(match[2], 10) : 0;
    if (!Number.isFinite(volume)) return null;
    return { volume, chapter: Number.isFinite(chapter) ? chapter : 0 };
}

/**
 * 从章节名解析章号（如「第3章」→ 3）。
 *
 * 与 `parseModeUnitPath` 同属单元身份解析，供不便拿完整路径的调用方使用。
 *
 * @param chapterName - 章节名
 * @returns 章号；解析失败返回 0
 */
export function parseChapterNumberFromName(chapterName: string): number {
    const match = String(chapterName || '').match(/第(\d+)章/);
    if (!match) return 0;
    const num = parseInt(match[1], 10);
    return Number.isFinite(num) ? num : 0;
}

/**
 * 从任意文本（路径/卷名/标签）解析卷号（如「第2卷」→ 2）。
 *
 * 为什么要这个：2026-12-04 审计发现全仓有 **22 处**自写 `/第(\d+)卷/`，
 * 散在导出/结算/审查/画布/协同等 22 个文件里。同一种解析 22 份实现，
 * 任何一处写错（如支持「第02卷」而别处不支持）就会让该功能单独出错。
 *
 * 与 `parseBodyPathVolume` 的区别：后者要求「第N卷/第N章」同时出现（正文路径），
 * 本函数只取卷号，适用于「第2卷」这种单独字符串。
 *
 * @param text - 任意含「第N卷」的文本
 * @returns 卷号；无法解析返回 0（与 parseChapterNumberFromName 的约定一致）
 * @example
 * ```ts
 * parseVolumeNumberFromText('第2卷'); // 2
 * parseVolumeNumberFromText('03-大纲与章节/正文/第12卷/第3章_开端_正文.md'); // 12
 * parseVolumeNumberFromText('第02卷'); // 2（前导零可接受）
 * ```
 */
export function parseVolumeNumberFromText(text: string): number {
    const match = String(text || '').match(/第(\d+)卷/);
    if (!match) return 0;
    const num = parseInt(match[1], 10);
    return Number.isFinite(num) ? num : 0;
}

function readUnitNumber(file: TFile, mode: CreationMode): number | null {
    // 不限制位数：第1000节/集也必须能识别
    const pattern = mode === 'short' ? /第(\d+)节/ : mode === 'script' ? /第(\d+)集/ : /第(\d+)章/;
    const match = file.name.match(pattern) || file.path.match(pattern);
    return match ? parseInt(match[1], 10) : null;
}

function unitInfo(app: App, file: TFile, mode: CreationMode, legacy: boolean): ModeUnitInfo | null {
    const number = readUnitNumber(file, mode);
    // 0 是合法编号（第0节/序章），不能用 falsy 判断
    if (number === null) return null;
    const cache = app.metadataCache.getFileCache(file);
    const title = (cache?.frontmatter?.['标题'] || cache?.frontmatter?.['title'] || '').toString().trim();
    const status = (cache?.frontmatter?.['status'] || '').toString().trim();
    const words = Number(cache?.frontmatter?.['word_count'] || 0);
    return {
        unitName: modeUnitDisplay(number, mode),
        number,
        title,
        status,
        words: Number.isFinite(words) ? words : 0,
        file,
        legacy,
    };
}

/**
 * 读取短篇/剧本正文单元；新结构优先，旧版长篇结构仅作为兼容回退
 *
 * @param app - Obsidian 应用实例
 * @param project - 项目（路径或对象）
 * @param mode - 模式
 * @param files - 可选的仓库文件快照（选择页复用，避免逐项目全库扫描）
 * @returns 结果数组
 */
export function listModeUnits(app: App, project: string, mode: CreationMode, files?: TFile[]): ModeUnitInfo[] {
    if (mode === 'long') return [];
    const dir = modeBodyDir(project, mode);
    // 同时接受 `第03节.md`、`第3节 开端.md`、`第3节_开端.md`（body-path 也认这些）
    const pattern = mode === 'short'
        ? /^第\d+节(?:[\s_].*)?\.md$/
        : /^第\d+集(?:[\s_].*)?\.md$/;
    // own 与 legacy 共用同一次全库扫描：own 命中时不跑 legacy，命中语义不变
    const allFiles = files ?? app.vault.getFiles();
    const own = allFiles
        .filter(file => file.path.startsWith(`${dir}/`) && pattern.test(file.name))
        .map(file => unitInfo(app, file, mode, false))
        .filter((item): item is ModeUnitInfo => !!item);

    if (own.length > 0) return own.sort((a, b) => a.number - b.number);

    // 兼容旧短篇/剧本项目：此前写入 03-大纲与章节/正文/第N卷/第N章_正文.md
    const legacyPrefix = `${project}/03-大纲与章节/正文/`;
    const legacy = allFiles
        .filter(file => file.path.startsWith(legacyPrefix) && /^第\d+章(?:[_\s].*)?_正文\.md$/.test(file.name))
        .map(file => {
            const numMatch = file.name.match(/第(\d+)章/);
            if (!numMatch) return null;
            const number = parseInt(numMatch[1], 10);
            const cache = app.metadataCache.getFileCache(file);
            const title = (cache?.frontmatter?.['标题'] || cache?.frontmatter?.['title'] || '').toString().trim();
            const status = (cache?.frontmatter?.['status'] || '').toString().trim();
            return {
                unitName: modeUnitDisplay(number, mode),
                number,
                title,
                status,
                words: Number(cache?.frontmatter?.['word_count'] || 0) || 0,
                file,
                legacy: true,
            };
        })
        .filter((item): item is ModeUnitInfo => !!item);

    return legacy.sort((a, b) => a.number - b.number);
}

/**
 * 找下一个待写单元。
 *
 * @param units - 单元数
 * @returns 单元或 null
 */
export function findNextModeUnit(units: ModeUnitInfo[]): ModeUnitInfo | null {
    return units.find(unit => !isWrittenOrSettledStatus(unit.status)) || units[units.length - 1] || null;
}

/**
 * 导出的章节数据（与 engine/export/manuscript-compiler 的输入兼容）
 *
 * @param app - Obsidian 应用实例
 * @param project - 项目（路径或对象）
 * @param mode - 模式
  * @returns string }>> 结果
 */
export async function collectModeManuscript(
    app: App,
    project: string,
    mode: CreationMode
): Promise<Array<{ volume: string; chapter: string; chapterNum: number; title: string; content: string; path: string; status?: string }>> {
    const units = listModeUnits(app, project, mode);
    const result = [];
    for (const unit of units) {
        const content = await app.vault.read(unit.file);
        result.push({
            volume: '',
            chapter: unit.unitName,
            chapterNum: unit.number,
            title: unit.title,
            content,
            path: unit.file.path,
            status: unit.status,
        });
    }
    return result;
}
