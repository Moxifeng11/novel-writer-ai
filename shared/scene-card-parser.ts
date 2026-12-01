/**
 * scene-card-parser.ts — 场景分镜卡纯文本解析（单一真源）
 *
 * 场景卡存储在 `第N章_Scene展开.md`，格式由
 * `ui/full-writer/scene-outline-format.ts#serializeScenes` 生成。
 * 本模块只做「文本 → 场景卡」的纯解析，不依赖 Obsidian / engine，
 * 供全屏写作面板、协同写作场景卡 Tab 与审计规则共用。
 *
 * 标题正则与 `engine/scene-expander.ts#SCENE_HEADING_SOURCE` 保持一致；
 * `tests/unit/shared/scene-card-parser.test.ts` 用 parity 用例防止漂移。
 */
import { parseSceneField } from './scene-card';

/** 场景标题行：兼容 ## / ### / ####、中文「场景N」与英文「sceneN」 */
const SCENE_HEADING_SOURCE =
    '^#{2,6}[ \\t]*(?:场景[ \\t]*([一二三四五六七八九十百千万亿零〇两]+|\\d+)|scene[ \\t]*(\\d+))[ \\t]*[：:][ \\t]*(.*)$';

/** 解析出的场景卡（保留原始字段值，不映射为 ExtendedSceneData） */
export interface ParsedSceneCard {
    /** 场景序号（标题可解析时用标题，否则按出现顺序） */
    index: number;
    /** 场景名 */
    name: string;
    /** 规范化字段名 → 值（空值保留空串） */
    fields: Record<string, string>;
    /** 原始片段 */
    raw: string;
}

/** 字段别名：规范化键 → 文件中可能出现的写法（英文优先） */
const FIELD_ALIASES: ReadonlyArray<readonly [string, readonly string[]]> = [
    ['pov', ['pov', '视角']],
    ['time', ['time', '场景时间']],
    ['location', ['location', '场景地点']],
    ['entry_state', ['entry_state', '入场状态']],
    ['objective', ['objective', '目标']],
    ['conflict', ['conflict', '冲突']],
    ['turn', ['turn', '场景转折']],
    ['exit_state', ['exit_state', '离场状态']],
    ['emotion_arc', ['emotion_arc', '情绪弧']],
    ['sensory_hook', ['sensory_hook', '感官钩子']],
    ['memory_trigger', ['memory_trigger', '记忆触发']],
    ['body_reaction', ['body_reaction', '身体反应']],
    ['subtext', ['subtext', '潜台词']],
    ['relationship_shift', ['relationship_shift', '关系变化']],
    ['key_scene', ['key_scene', '名场面']],
    ['dialogue_function', ['dialogue_function', '对话功能']],
    ['cliffhanger', ['cliffhanger', '结尾钩子']],
    ['craft_notes', ['craft_notes', '工艺备注']],
    ['characters', ['characters', '出场人物']],
    ['timeline', ['timeline', '时间线']],
    ['conflict_type', ['conflict_type', '冲突类型']],
    ['pleasure_type', ['pleasure_type', '爽点类型']],
    ['info_increment', ['info_increment', '信息增量']],
    ['foreshadow_plant', ['foreshadow_plant', '伏笔埋设']],
    ['foreshadow_recover', ['foreshadow_recover', '伏笔回收']],
    ['word_count', ['word_count', '预估字数']],
    ['status', ['status', '状态']],
];

/** 中文数字 → 阿拉伯数字（支持到千位，够场景序号用） */
function parseChineseNumber(input: string): number | null {
    const text = String(input || '').trim();
    if (!text) return null;
    if (/^\d+$/.test(text)) return parseInt(text, 10);
    const digits: Record<string, number> = {
        零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4,
        五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
    };
    const units: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };
    let total = 0;
    let section = 0;
    let number = 0;
    for (const ch of text) {
        if (ch in digits) {
            number = digits[ch];
            continue;
        }
        const unit = units[ch];
        if (unit) {
            section += (number || (unit === 10 ? 1 : 0)) * unit;
            number = 0;
            continue;
        }
        return null;
    }
    total += section + number;
    return total > 0 ? total : null;
}

/**
 * 提取单个字段值（复用 `shared/scene-card.ts` 的同一套字段解析）。
 *
 * @param content - 单个场景片段
 * @param field - 字段名或中文别名
 * @returns 去首尾空白的值；不存在时为空串
 * @example
 * extractSceneField('pov: 林昭\ntime: 黄昏', 'pov'); // '林昭'
 */
export function extractSceneField(content: string, field: string): string {
    return parseSceneField(content, field);
}

/**
 * 解析整章 Scene 展开文本。
 *
 * @param markdown - Scene 展开文件内容
 * @returns 场景卡数组；空文本或没有标题时返回空数组
 * @example
 * parseSceneCards('## 场景1：初入山门\npov: 林昭\n');
 */
export function parseSceneCards(markdown: string): ParsedSceneCard[] {
    const content = String(markdown || '');
    if (!content.trim()) return [];

    const regex = new RegExp(SCENE_HEADING_SOURCE, 'gim');
    const headings: Array<{ index: number; name: string; start: number; end: number }> = [];
    let match: RegExpExecArray | null;
    while ((match = regex.exec(content)) !== null) {
        let index = headings.length + 1;
        if (match[1] !== undefined) {
            index = parseChineseNumber(match[1]) ?? index;
        } else if (match[2] !== undefined) {
            index = parseInt(match[2], 10) || index;
        }
        headings.push({
            index,
            name: (match[3] || '').trim(),
            start: match.index,
            end: match.index + match[0].length,
        });
    }

    return headings.map((heading, i) => {
        const end = i + 1 < headings.length ? headings[i + 1].start : content.length;
        const raw = content.slice(heading.start, end);
        const fields: Record<string, string> = {};
        for (const [key, aliases] of FIELD_ALIASES) {
            let value = '';
            for (const alias of aliases) {
                value = extractSceneField(raw, alias);
                if (value) break;
            }
            fields[key] = value;
        }
        return { index: heading.index, name: heading.name, fields, raw };
    });
}
