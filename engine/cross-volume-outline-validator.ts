/**
 * cross-volume-outline-validator.ts — 跨卷大纲一致性校验器
 *
 * 基于正则提取信息，不调用 AI。
 * 对多卷大纲文本与全局蓝图进行跨卷一致性验证。
 *
 * ## 匹配算法演进
 *
 * 第一代：`extractKeywords` + `matchesKeywords` — 基于分隔符的精确关键词匹配。
 * 第二代：`fuzzyMatchName` — 基于字符重叠度的滑动窗口模糊匹配。
 * 第三代：`smartMatchName` — 双策略融合（精确优先，模糊兜底）。
 *
 * 演进原因：解决分隔符无法穷举、换题材后命名风格变化导致的误报问题。
 *   - 第一代依赖固定分隔符拆分，遇到非常规命名或新题材时容易漏匹配；
 *   - 第二代通过字符重叠度提升召回率，但短名称易误判；
 *   - 第三代结合两者优势，精确匹配快速短路，模糊匹配兜底召回。
 */

/**
 * 问题严重度。
 */
export type IssueSeverity = 'critical' | 'warning';

/**
 * 校验问题。
 */
export interface ValidationIssue {
    type: string;
    severity: IssueSeverity;
    message: string;
    volumeIndex?: number;
    relatedVolumes?: number[];
}

/**
 * 跨卷校验报告。
 */
export interface CrossVolumeValidationReport {
    isValid: boolean;
    criticalIssues: ValidationIssue[];
    warningIssues: ValidationIssue[];
    checkedAt: number;
}

/**
 * 卷冲突信息。
 */
export interface VolumeConflictInfo {
    hasConflict: boolean;
    conflictType: 'count_mismatch' | 'range_mismatch' | 'none';
    message: string;
    details: string;
}

/**
 * 蓝图转折点。
 */
export interface BlueprintTurningPoint {
    name: string;
    expectedVolume: number;
    expectedChapterRange?: [number, number];
}

/**
 * 蓝图伏笔。
 */
export interface BlueprintForeshadow {
    name: string;
    buryVolume: number;
    expectedRevealVolume: number;
}

/**
 * 蓝图势力事件。
 */
export interface BlueprintFactionEvent {
    factionName: string;
    eventType: 'rise' | 'fall' | 'transform';
    expectedVolume: number;
}

/**
 * 从中文名称中提取2-4字核心关键词
 * 算法：按常见中文分隔符拆分，保留2-4字片段
 * 例如：「苍穹之痕觉醒」→ ["苍穹", "觉醒"]
 * 例如：「灭门真凶浮现」→ ["灭门", "真凶", "浮现"]
 * 例如：「幽渊第七氏族」→ ["幽渊", "氏族"]
 * @param name - 名称
 * @returns 结果数组
 */
export function extractKeywords(name: string): string[] {
    // 移除括号及其中内容
    const cleaned = name.replace(/[（(][^）)]*[）)]/g, '');
    // 按分隔符拆分
    const parts = cleaned.split(/[之的与和、，,\s\-—]+/).filter(p => p.length >= 2 && p.length <= 4);
    // 如果拆分后为空，取原名称的2-4字片段
    if (parts.length === 0 && cleaned.length >= 2) {
        if (cleaned.length <= 4) {
            return [cleaned];
        }
        return [cleaned.slice(0, 2), cleaned.slice(-2)];
    }
    return parts;
}

/**
 * 检查目标文本中是否包含所有关键词
 * @param keywords - 关键词列表
 * @param text - 文本内容
 * @returns 是否成功
 */
export function matchesKeywords(keywords: string[], text: string): boolean {
    if (keywords.length === 0) return true;
    return keywords.every(kw => text.includes(kw));
}

/**
 * 基于字符重叠度的模糊匹配函数，用于判断蓝图名称是否在文本中被提及。
 *
 * 算法原理：
 * 1. 预处理名称：去除括号内容和常见标点
 * 2. 短名称（≤4字）或去重字符不足3个时返回 false（走精确匹配）
 * 3. 计算窗口大小（名称长度×2，最小15），在文本中滑动窗口
 * 4. 统计每个窗口内与名称去重字符集的匹配数，计算匹配度
 * 5. 若最大匹配度 ≥ 阈值（默认0.6），返回 true
 *
 * 性能优化：一旦找到匹配度达标的窗口立即返回（提前终止）。
 *
 * @param name - 蓝图名称
 * @param text - 待匹配的文本
 * @param options - 可选配置
 * @param options.threshold - 匹配度阈值，默认 0.6
 * @param options.minWindowSize - 最小窗口大小，默认 15
 * @returns 是否模糊匹配成功
 */
export function fuzzyMatchName(
    name: string,
    text: string,
    options?: { threshold?: number; minWindowSize?: number },
): boolean {
    if (!name || !text) return false;

    const threshold = options?.threshold ?? 0.6;
    const minWindowSize = options?.minWindowSize ?? 15;

    let cleaned = name.replace(/[（(][^）)]*[）)]/g, '');
    cleaned = cleaned.replace(/[，。、！？：；""''「」『』（）()]/g, '');

    if (cleaned.length <= 4) return false;

    const charSet = new Set(cleaned);
    const totalChars = charSet.size;
    if (totalChars < 3) return false;

    const windowSize = Math.max(cleaned.length * 2, minWindowSize);

    if (text.length <= windowSize) {
        let matchCount = 0;
        for (const ch of text) {
            if (charSet.has(ch)) matchCount++;
        }
        return matchCount / totalChars >= threshold;
    }

    for (let i = 0; i <= text.length - windowSize; i++) {
        const window = text.slice(i, i + windowSize);
        let matchCount = 0;
        const seen = new Set<string>();
        for (const ch of window) {
            if (charSet.has(ch) && !seen.has(ch)) {
                seen.add(ch);
                matchCount++;
            }
        }
        if (matchCount / totalChars >= threshold) {
            return true;
        }
    }

    return false;
}

/**
 * 双策略名称匹配封装函数，结合精确关键词匹配与模糊字符重叠度匹配。
 *
 * 设计意图：
 * 1. 优先使用精确关键词匹配（策略 A），利用其计算成本低、准确率高的特点进行快速短路判断
 * 2. 精确匹配失败时，降级到模糊匹配（策略 B），通过字符重叠度捕捉表述差异、语序变化等情况
 * 3. 这种"先快后慢、先准后宽"的分层策略，在保证召回率的同时兼顾了整体性能
 *
 * @param name - 蓝图名称（待匹配的目标名称）
 * @param text - 被搜索的文本内容
 * @returns 匹配成功返回 true，失败返回 false
 */
export function smartMatchName(name: string, text: string): boolean {
    const keywords = extractKeywords(name);
    if (matchesKeywords(keywords, text)) {
        return true;
    }
    return fuzzyMatchName(name, text);
}

/**
 * 蓝图人物状态。
 */
export interface BlueprintCharacterState {
    characterName: string;
    expectedStates: Array<{ volume: number; state: string }>;
}

/**
 * 全局故事线蓝图。
 */
export interface GlobalStorylineBlueprint {
    turningPoints?: BlueprintTurningPoint[];
    requiredForeshadows?: BlueprintForeshadow[];
    factionTimeline?: BlueprintFactionEvent[];
    characterTimeline?: BlueprintCharacterState[];
    expectedChapterRanges?: Array<[number, number]>;
}

interface ParsedVolume {
    index: number;
    rawText: string;
    chapterRange: [number, number] | null;
    characterStates: Map<string, string[]>;
    foreshadowReveals: string[];
    factionEvents: Map<string, string[]>;
    turningPointMentions: string[];
    hasSubplot: boolean;
    subplotRelatedChapters: number[];
}

const RE_CHAPTER_RANGE = /第(\d+)章\s*[-~至]\s*第(\d+)章/;

/**
 * 角色状态词表（AR77 缺陷 195）。
 *
 * ## 之前的两套口径（真实 bug）
 *
 * `extractCharacterStates` 的提取正则只认 9 个词：
 * `死亡|重伤|失踪|昏迷|活跃|出场|退场|隐居|牺牲`
 *
 * 而判定用的 `DEATH_STATES` / `ACTIVE_STATES` 是另外 8+8 个词：
 * `阵亡` `陨落` `现身` `战斗` … 都在判定表里、却**提取不到**。
 *
 * 后果：大纲写「**林昭**：阵亡」时 `characterStates` 是空的，
 * 后面「现身」也提取不到 → 「退场→出场」这类矛盾**永远不报**（假阴性）。
 *
 * ## 修法
 *
 * 提取与判定共用同一份词表（`ALL_STATE_WORDS`），
 * 由 `DEATH_STATES` + `ACTIVE_STATES` + 中间态派生，不再手写第二份。
 */
const DEATH_STATES = ['死亡', '阵亡', '陨落', '陨命', '身亡', '死去', '被杀', '逝去'];
const ACTIVE_STATES = ['活跃', '出场', '行动', '现身', '登场', '对话', '战斗', '出现'];
/** 中间态（既非死亡也非活跃，但仍是有效的角色状态标记） */
const TRANSITION_STATES = ['重伤', '失踪', '昏迷', '退场', '隐居', '牺牲'];

/**
 * 提取用的全部状态词（由上面三张表派生，避免两套口径漂移）。
 *
 * 按长度降序排列，保证正则交替时优先匹配长词（`陨命` 先于 `陨`）。
 */
const ALL_STATE_WORDS: string[] = Array.from(
    new Set([...DEATH_STATES, ...ACTIVE_STATES, ...TRANSITION_STATES]),
).sort((a, b) => b.length - a.length);

/** 提取正则用的状态词交替串（转义后拼接） */
const STATE_ALT = ALL_STATE_WORDS
    .map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|');
const SUBLINE_MARKERS = ['支线', '番外', '外传', '侧线'];
const FORESHADOW_REVEAL_WORDS = ['回收', '揭晓', '揭露', '解开', '揭晓', '真相大白', '揭开'];
/** 势力崛起/兴盛的关键词（导出以便生成侧提示词与校验侧判定保持单一来源） */
export const FACTION_RISE_WORDS = ['崛起', '兴盛', '壮大', '称霸', '登顶'];
/** 势力覆灭/衰落的关键词（同上） */
export const FACTION_FALL_WORDS = ['覆灭', '灭亡', '衰落', '瓦解', '被灭', '衰败'];
const CAUSAL_CONNECTORS = ['因此', '于是', '导致', '因为', '源于', '引出', '牵扯', '牵连', '牵连主线', '回归主线'];

function extractChapterRange(text: string): [number, number] | null {
    const m = text.match(RE_CHAPTER_RANGE);
    if (!m) return null;
    const start = parseInt(m[1], 10);
    const end = parseInt(m[2], 10);
    if (isNaN(start) || isNaN(end) || start > end) return null;
    return [start, end];
}

function extractCharacterStates(text: string): Map<string, string[]> {
    const map = new Map<string, string[]>();

    // 匹配 "**姓名**：...状态..." 或 "姓名（状态）" 或表格行中的人物
    const patterns = [
        new RegExp(`\\*\\*([^*【】（）\\n]{1,8})\\*\\*[：:]\\s*([^\\n]*(?:${STATE_ALT})[^\\n]*)`, 'g'),
        new RegExp(`([^\\s【】（）]{1,8})[（(]([^）)]*(?:${STATE_ALT})[^）)]*)[）)]`, 'g'),
        new RegExp(`\\|\\s*([^|\\n]{1,8})\\s*\\|\\s*([^|\\n]*(?:${STATE_ALT})[^|\\n]*)\\s*\\|`, 'g'),
    ];

    /**
     * 清洗提取到的「名字」（AR77 缺陷 195）。
     *
     * `contextRe` 的 `{1,8}` 会贪婪吞掉 markdown 标记与冒号：
     * 实测 `**沈默**：死亡。` 被提取成名字 `**沈默**：`，
     * 于是同一角色在报告里被报两次（`沈默` 与 `**沈默**：` 各一条 critical）。
     *
     * @param raw - 正则捕获的原始名字
     * @returns 清洗后的名字；不像名字时返回空串
     */
    const cleanName = (raw: string): string => {
        const trimmed = raw
            .replace(/^[*_`~#>\s]+/, '')
            .replace(/[*_`~#>\s：:，,。.、]+$/, '')
            .trim();
        if (trimmed.length < 2) return '';
        // 残留 markdown / 标点 / 空白 → 不是名字
        if (/[*_`~#>：:，,。.、\s]/.test(trimmed)) return '';
        return trimmed;
    };

    for (const re of patterns) {
        let m: RegExpExecArray | null;
        while ((m = re.exec(text)) !== null) {
            const name = cleanName(m[1]);
            if (!name) continue;
            const state = m[2].trim();
            if (!map.has(name)) map.set(name, []);
            map.get(name)!.push(state);
        }
    }

    // 上下文模式："XXX 在...后死亡" / "XXX 仍然活跃"
    const contextRe = /([^\s，。！？\n【】（）]{1,8})\s*(?:在[^\n]*?后|仍然|依旧|继续|从此)?\s*(死亡|阵亡|陨落|重伤|失踪|昏迷|退场|隐居|牺牲|活跃|出场)/g;
    let cm: RegExpExecArray | null;
    while ((cm = contextRe.exec(text)) !== null) {
        const name = cleanName(cm[1]);
        if (!name) continue;
        const state = cm[2].trim();
        if (!map.has(name)) map.set(name, []);
        if (!map.get(name)!.includes(state)) map.get(name)!.push(state);
    }

    return map;
}

/**
 * 判断本卷是否有支线（AR77 缺陷 188）。
 *
 * 旧实现 `SUBLINE_MARKERS.some(m => text.includes(m))` 是纯子串匹配，
 * 「**本卷不设支线**」「无支线」「支线暂缓」都会命中「支线」→
 * `hasSubplot = true` → 立刻触发两条误报：
 *
 * - critical「支线内容缺少与主线的因果连接」
 * - warning「支线伏笔与主线关联薄弱」
 *
 * 而这两条会驱动 `ai-outline-generator` 的定向修复循环，白白烧掉多轮 AI 调用。
 *
 * 修法：命中标记后先看**它前面有没有否定**（不设/没有/无/暂不/不含/去掉）。
 *
 * @param text - 本卷大纲原文
 * @returns 是否真的写了支线
 */
export function hasSubplot(text: string): boolean {
    const NEGATION_BEFORE = /(?:不设|没有|无|暂不|不含|去掉|取消|省去|略去|暂无|不安排|不写)/;
    // 否定也可能在标记之后：「支线暂缓」「支线先不写」
    const NEGATION_AFTER = /^(?:暂缓|先不|不写|略过|跳过|省略|暂缺|不安排)/;
    return SUBLINE_MARKERS.some(marker => {
        const idx = text.indexOf(marker);
        if (idx === -1) return false;
        // 看标记前 8 个字（够覆盖「本卷不设」「本卷暂时没有」这类表述）
        const prefix = text.slice(Math.max(0, idx - 8), idx);
        if (NEGATION_BEFORE.test(prefix)) return false;
        // 看标记后 4 个字（覆盖「支线暂缓」「支线先不写」）
        const suffix = text.slice(idx + marker.length, idx + marker.length + 4);
        if (NEGATION_AFTER.test(suffix)) return false;
        return true;
    });
}

function extractSubplotChapters(text: string): number[] {
    const chapters: number[] = [];
    const re = /第(\d+)章/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
        const n = parseInt(m[1], 10);
        if (!isNaN(n)) chapters.push(n);
    }
    return chapters;
}

function isDeathState(states: string[]): boolean {
    return states.some(s => DEATH_STATES.some(ds => s.includes(ds)));
}

function isActiveState(states: string[]): boolean {
    return states.some(s => ACTIVE_STATES.some(as => s.includes(as)));
}

/**
 * 跨卷大纲校验器。
 */
export class CrossVolumeOutlineValidator {
    /**
     * 校验。
     * @param volumes - 卷列表
     * @param blueprint - 全局蓝图
      * @returns CrossVolumeValidationReport 实例
     */
    validate(volumes: string[], blueprint: GlobalStorylineBlueprint): CrossVolumeValidationReport {
        const criticalIssues: ValidationIssue[] = [];
        const warningIssues: ValidationIssue[] = [];

        const parsedVolumes: ParsedVolume[] = volumes.map((rawText, index) => ({
            index,
            rawText,
            chapterRange: extractChapterRange(rawText),
            characterStates: extractCharacterStates(rawText),
            foreshadowReveals: [],
            factionEvents: new Map(),
            turningPointMentions: [],
            hasSubplot: hasSubplot(rawText),
            subplotRelatedChapters: extractSubplotChapters(rawText),
        }));

        // 1. 章节号连续性检查
        this.checkChapterContinuity(parsedVolumes, criticalIssues, warningIssues);

        // 2. 人物一致性（主线 critical）
        this.checkCharacterConsistency(parsedVolumes, criticalIssues, warningIssues, blueprint);

        // 3. 主线事件衔接
        this.checkTurningPoints(parsedVolumes, criticalIssues, blueprint);

        // 4. 伏笔回收
        this.checkForeshadowReveals(parsedVolumes, criticalIssues, warningIssues, blueprint);

        // 5. 势力格局
        this.checkFactionTimeline(parsedVolumes, criticalIssues, blueprint);

        // 6. 支线-主线连接逻辑
        this.checkSubplotConnection(parsedVolumes, criticalIssues, warningIssues);

        return {
            isValid: criticalIssues.length === 0,
            criticalIssues,
            warningIssues,
            checkedAt: Date.now(),
        };
    }

    private checkChapterContinuity(
        volumes: ParsedVolume[],
        criticalIssues: ValidationIssue[],
        warningIssues?: ValidationIssue[],
    ): void {
        const sorted = [...volumes].filter(v => v.chapterRange !== null);
        sorted.sort((a, b) => (a.chapterRange![0] - b.chapterRange![0]));

        // 对没有识别到章节范围的卷发出 warning（提示格式可能异常）
        if (warningIssues) {
            for (const v of volumes) {
                if (v.chapterRange === null) {
                    warningIssues.push({
                        type: 'chapter_range_missing',
                        severity: 'warning',
                        message: `第${v.index + 1}卷未识别到章节范围（格式可能异常），跳过连续性检查`,
                        volumeIndex: v.index,
                    });
                }
            }
        }

        // 只在物理相邻卷之间检查连续性（index 差为 1）
        for (let i = 1; i < sorted.length; i++) {
            const prev = sorted[i - 1];
            const curr = sorted[i];
            // 只有当两卷在原 volumes 数组中是物理相邻时才检查连续性
            if (Math.abs(curr.index - prev.index) !== 1) continue;
            const prevEnd = prev.chapterRange![1];
            const currStart = curr.chapterRange![0];
            if (currStart !== prevEnd + 1) {
                criticalIssues.push({
                    type: 'chapter_range_gap',
                    severity: 'critical',
                    message: `第${curr.index + 1}卷章节范围(${currStart}-${curr.chapterRange![1]})与第${prev.index + 1}卷(${prev.chapterRange![0]}-${prevEnd})不连续，缺失或重叠章号`,
                    volumeIndex: curr.index,
                    relatedVolumes: [prev.index, curr.index],
                });
            }
        }
    }

    private checkCharacterConsistency(
        volumes: ParsedVolume[],
        criticalIssues: ValidationIssue[],
        warningIssues: ValidationIssue[],
        blueprint: GlobalStorylineBlueprint,
    ): void {
        const allNames = new Set<string>();
        volumes.forEach(v => v.characterStates.forEach((_, name) => allNames.add(name)));

        // 蓝图中的角色时间线优先级更高
        if (blueprint.characterTimeline) {
            for (const cs of blueprint.characterTimeline) {
                const sorted = [...cs.expectedStates].sort((a, b) => a.volume - b.volume);
                for (let i = 1; i < sorted.length; i++) {
                    const prev = sorted[i - 1];
                    const curr = sorted[i];
                    const prevDead = DEATH_STATES.some(ds => prev.state.includes(ds));
                    const currActive = ACTIVE_STATES.some(as => curr.state.includes(as));
                    if (prevDead && currActive) {
                        criticalIssues.push({
                            type: 'character_state_conflict',
                            severity: 'critical',
                            message: `角色「${cs.characterName}」在第${prev.volume}卷状态为「${prev.state}」，第${curr.volume}卷却「${curr.state}」，存在矛盾`,
                            relatedVolumes: [prev.volume - 1, curr.volume - 1],
                        });
                    }
                }
            }
        }

        // 从文本提取的角色状态交叉验证
        for (const name of allNames) {
            const statesByVolume: Array<{ volume: number; states: string[] }> = [];
            for (const v of volumes) {
                const states = v.characterStates.get(name);
                if (states) statesByVolume.push({ volume: v.index + 1, states });
            }

            for (let i = 0; i < statesByVolume.length; i++) {
                const curr = statesByVolume[i];
                if (isDeathState(curr.states)) {
                    for (let j = i + 1; j < statesByVolume.length; j++) {
                        const later = statesByVolume[j];
                        if (isActiveState(later.states)) {
                            criticalIssues.push({
                                type: 'character_state_conflict',
                                severity: 'critical',
                                message: `角色「${name}」在第${curr.volume}卷呈现死亡/退场状态，第${later.volume}卷仍活跃出场，存在矛盾`,
                                relatedVolumes: [curr.volume - 1, later.volume - 1],
                            });
                        }
                    }
                }
            }
        }
    }

    private checkTurningPoints(
        volumes: ParsedVolume[],
        criticalIssues: ValidationIssue[],
        blueprint: GlobalStorylineBlueprint,
    ): void {
        if (!blueprint.turningPoints || blueprint.turningPoints.length === 0) return;

        for (const tp of blueprint.turningPoints) {
            const volIndex = tp.expectedVolume - 1;
            if (!Number.isFinite(volIndex) || volIndex < 0 || volIndex >= volumes.length) {
                criticalIssues.push({
                    type: 'turning_point_missing',
                    severity: 'critical',
                    message: `蓝图转折点「${tp.name}」预期在第${tp.expectedVolume}卷，但大纲只有${volumes.length}卷`,
                    volumeIndex: volIndex,
                });
                continue;
            }

            // 转折点只发生一次：只要在预期卷或更早的卷出现过，就不算缺失。
            // 否则蓝图 expectedVolume 一旦偏差，就会要求后续卷重复写已发生的事件，
            // 触发整卷重写（耗时）并最终留下「降级生成」标记（质量假象）。
            const mentioned = volumes
                .slice(0, volIndex + 1)
                .some(v => smartMatchName(tp.name, v.rawText));
            if (!mentioned) {
                criticalIssues.push({
                    type: 'turning_point_missing',
                    severity: 'critical',
                    message: `第${tp.expectedVolume}卷大纲未提及蓝图规划的关键转折点「${tp.name}」`,
                    volumeIndex: volIndex,
                });
            }
        }
    }

    private checkForeshadowReveals(
        volumes: ParsedVolume[],
        criticalIssues: ValidationIssue[],
        warningIssues: ValidationIssue[],
        blueprint: GlobalStorylineBlueprint,
    ): void {
        // 主线伏笔检查
        if (blueprint.requiredForeshadows && blueprint.requiredForeshadows.length > 0) {
            for (const fs of blueprint.requiredForeshadows) {
                const expectedVol = fs.expectedRevealVolume;
                const revealed = Array.from({ length: Math.min(expectedVol, volumes.length) }, (_, i) => i)
                    .some(i => smartMatchName(fs.name, volumes[i].rawText));
                if (!revealed) {
                    if (expectedVol <= volumes.length) {
                        criticalIssues.push({
                            type: 'foreshadow_not_revealed',
                            severity: 'critical',
                            message: `蓝图要求伏笔「${fs.name}」必须在第${expectedVol}卷前回收，但前${expectedVol}卷大纲均未安排回收`,
                            relatedVolumes: Array.from({ length: expectedVol }, (_, i) => i),
                        });
                    } else {
                        warningIssues.push({
                            type: 'foreshadow_not_revealed',
                            severity: 'warning',
                            message: `蓝图要求伏笔「${fs.name}」在第${expectedVol}卷回收，但当前仅提供${volumes.length}卷大纲`,
                        });
                    }
                }
            }
        }

        // 支线伏笔 warning 检查：仅根据文本自身
        for (const v of volumes) {
            if (v.hasSubplot) {
                const subplotText = v.rawText;
                const hasReveal = FORESHADOW_REVEAL_WORDS.some(w => subplotText.includes(w));
                if (!hasReveal) {
                    warningIssues.push({
                        type: 'subplot_foreshadow_weak',
                        severity: 'warning',
                        message: `第${v.index + 1}卷含支线内容，但未明确安排任何伏笔回收/揭晓，可能导致支线缺乏收束感`,
                        volumeIndex: v.index,
                    });
                }
            }
        }
    }

    /**
     * 判断某个势力名附近是否出现指定事件词（AR77 缺陷 196）。
     *
     * 旧实现只判「该卷任意位置出现事件词」，于是「玄天宗派人追杀…
     * 与此同时万剑门崛起」会让玄天宗过关。
     *
     * 判据：事件词必须与势力名**在同一句内**（句读边界 `。！？；\n`）。
     * 不用固定字数窗口——60 字在短段落里会把隔壁势力的事件也包进来
     *（实测「玄天宗…与此同时万剑门崛起」在 60 字内仍误判为真）。
     *
     * @param text - 本卷大纲原文
     * @param factionName - 目标势力名
     * @param eventWords - 事件词表（崛起/覆灭）
     * @returns 是否在同句内出现
     */
    private hasEventNearName(text: string, factionName: string, eventWords: string[]): boolean {
        if (!text || !factionName) return false;
        // 两级判据：同句完整名 OR 同句任一关键词。
        //
        // 关键词级是必要的：既有用例「幽渊第七氏族」在势力变动段、
        // 「幽渊势力在暗中壮大」在主要事件段，是同一势力（关键词「幽渊」），
        // 只认完整名会把它误报成 critical（既有 v2 修复已锁此行为）。
        //
        // 同时仍拦得住「玄天宗…万剑门崛起」：两句里都没有玄天宗的同句事件词，
        // 「万剑门」也不含玄天宗的关键词。
        const keywords = extractKeywords(factionName);
        const sentences = text.split(/[。！？；\n]/);
        for (const sentence of sentences) {
            const mentionsFaction =
                sentence.includes(factionName)
                || keywords.some(kw => sentence.includes(kw));
            if (!mentionsFaction) continue;
            if (eventWords.some(w => sentence.includes(w))) return true;
        }
        return false;
    }

    private checkFactionTimeline(
        volumes: ParsedVolume[],
        criticalIssues: ValidationIssue[],
        blueprint: GlobalStorylineBlueprint,
    ): void {
        if (!blueprint.factionTimeline || blueprint.factionTimeline.length === 0) return;

        for (const fe of blueprint.factionTimeline) {
            const volIndex = fe.expectedVolume - 1;
            if (volIndex < 0 || volIndex >= volumes.length) continue;

            const vol = volumes[volIndex];
            const factionMentioned = smartMatchName(fe.factionName, vol.rawText);
            // AR77 缺陷 196：崛起/覆灭词必须出现在**该势力名附近**。
            //
            // 旧实现是两个独立条件：该卷出现势力名 && 该卷任意位置出现「崛起」。
            // 于是「玄天宗派人追杀…与此同时万剑门崛起」会让**玄天宗**过关 ——
            // 崛起的是万剑门，不是玄天宗。
            //
            // 改为邻域判据：势力名前后 FACTION_EVENT_WINDOW 字内
            // 必须出现对应的崛起/覆灭词。
            const matched =
                factionMentioned &&
                (fe.eventType === 'transform'
                    || (fe.eventType === 'rise'
                        && this.hasEventNearName(vol.rawText, fe.factionName, FACTION_RISE_WORDS))
                    || (fe.eventType === 'fall'
                        && this.hasEventNearName(vol.rawText, fe.factionName, FACTION_FALL_WORDS)));

            if (!matched) {
                const eventDesc = fe.eventType === 'rise' ? '崛起/兴盛' : fe.eventType === 'fall' ? '覆灭/衰落' : '重大变化';
                criticalIssues.push({
                    type: 'faction_timeline_mismatch',
                    severity: 'critical',
                    message: `蓝图要求「${fe.factionName}」在第${fe.expectedVolume}卷应发生${eventDesc}，但该卷大纲未体现此事件`,
                    volumeIndex: volIndex,
                });
            }
        }
    }

    private checkSubplotConnection(
        volumes: ParsedVolume[],
        criticalIssues: ValidationIssue[],
        warningIssues: ValidationIssue[],
    ): void {
        for (const v of volumes) {
            if (!v.hasSubplot) continue;

            const text = v.rawText;

            // 检查是否含有因果连接词
            const hasCausal = CAUSAL_CONNECTORS.some(c => text.includes(c));
            if (!hasCausal) {
                criticalIssues.push({
                    type: 'subplot_mainline_disconnect',
                    severity: 'critical',
                    message: `第${v.index + 1}卷支线内容缺少与主线的因果连接（如"因此""源于""回归主线"等），可能形成逻辑断裂`,
                    volumeIndex: v.index,
                });
            }

            // 支线内部逻辑 warning：检查支线是否明确收束
            const hasResolution = /支线.{0,20}(收束|结束|完结|收尾|回归|并入)/.test(text) ||
                /(收束|结束|完结|收尾).{0,20}支线/.test(text);
            if (!hasResolution) {
                warningIssues.push({
                    type: 'subplot_no_resolution',
                    severity: 'warning',
                    message: `第${v.index + 1}卷支线未在大纲中明确收束或回归主线，可能导致支线悬空`,
                    volumeIndex: v.index,
                });
            }
        }
    }

    /**
     * detectVolumeConflict 方法。
     * @param existingVolumes - 已有卷
     * @param newVolumeCount - 新卷数量
     * @param newChaptersPerVolume - 每卷新增章数
      * @returns VolumeConflictInfo 实例
     */
    detectVolumeConflict(existingVolumes: number, newVolumeCount: number, newChaptersPerVolume: number): VolumeConflictInfo {
        if (existingVolumes !== newVolumeCount) {
            const totalNewChapters = newVolumeCount * newChaptersPerVolume;
            return {
                hasConflict: true,
                conflictType: 'count_mismatch',
                message: `卷数量冲突：现有 ${existingVolumes} 卷，新规划 ${newVolumeCount} 卷`,
                details: `新规划总章节约 ${totalNewChapters} 章（${newChaptersPerVolume} 章/卷 × ${newVolumeCount} 卷），与现有卷数不一致，需重新对齐大纲结构。`,
            };
        }

        return {
            hasConflict: false,
            conflictType: 'none',
            message: '卷数量一致，无冲突',
            details: `现有 ${existingVolumes} 卷与新规划 ${newVolumeCount} 卷数量匹配。`,
        };
    }
}
