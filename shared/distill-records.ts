/**
 * distill-records.ts — 蒸馏回流的机器可读侧车（供「一键应用」消费）
 *
 * 背景：`.蒸馏回流待确认.md` 是给人看的清单，机器解析它等于把展示格式当契约。
 * 本模块把人读清单背后的**已解析记录**落成 JSON 侧车（与正文同目录），
 * 应用命令只读侧车，不再解析 Markdown。
 *
 * 边界：纯数据转换；不读盘、不写盘、不调用模型。
 *
 * @example
 * const record = buildDistillRecord(parseDistillLines(raw), '第5章', 5, { errors: [], warnings: [] });
 * const restored = parseDistillRecord(serializeDistillRecord(record));
 * restored?.lines[0].kind // 'C'
 */
import {
    DISTILL_LINE_KINDS,
    type DistillLineKind,
    type DistillParseResult,
    type DistillValidationResult,
} from './distill-contract';

/** 侧车结构版本 */
export const DISTILL_RECORD_VERSION = 1;

/** 一条可应用的蒸馏行（去掉 raw，保留 kind + fields） */
export interface DistillRecordLine {
    kind: DistillLineKind;
    fields: string[];
}

/** 蒸馏回流侧车 */
export interface DistillRecord {
    version: number;
    /** 章名（如「第5章 雨夜」） */
    chapterName: string;
    /** 章号（0 表示无法解析） */
    chapterNum: number;
    /** 卷号（可选；旧侧车没有，应用时回退扫描步骤目录） */
    volume?: number;
    /** 生成时间（ISO） */
    savedAt: string;
    lines: DistillRecordLine[];
    validation: {
        errors: string[];
        warnings: string[];
    };
}

/**
 * 从解析结果构建侧车。
 *
 * @param parsed - parseDistillLines 的结果
 * @param chapterName - 章名
 * @param chapterNum - 章号
 * @param validation - 校验结果
 * @param savedAt - 生成时间（默认当前时间；测试可注入）
 * @param volume - 卷号（可选；正文落盘时已知，供应用定位步骤文件）
 * @returns 侧车记录
 * @example
 * buildDistillRecord(parseDistillLines('C|第1章|x|y|z|k'), '第1章', 1, { errors: [], warnings: [] }).chapterNum // 1
 */
export function buildDistillRecord(
    parsed: DistillParseResult,
    chapterName: string,
    chapterNum: number,
    validation: DistillValidationResult,
    savedAt = new Date().toISOString(),
    volume?: number,
): DistillRecord {
    const lines: DistillRecordLine[] = [];
    for (const kind of DISTILL_LINE_KINDS) {
        for (const line of parsed.lines[kind] ?? []) {
            lines.push({ kind, fields: [...line.fields] });
        }
    }
    return {
        version: DISTILL_RECORD_VERSION,
        chapterName: String(chapterName ?? ''),
        chapterNum: Number.isFinite(chapterNum) ? chapterNum : 0,
        ...(Number.isFinite(volume) ? { volume } : {}),
        savedAt,
        lines,
        validation: {
            errors: [...(validation.errors ?? [])],
            warnings: [...(validation.warnings ?? [])],
        },
    };
}

/**
 * 解析侧车。损坏 / 无有效行 / 结构非法时返回 null（调用方按「没有可应用项」处理）。
 *
 * @param raw - 侧车文件原文
 * @returns 侧车记录或 null
 * @example
 * parseDistillRecord('not-json') // null
 */
export function parseDistillRecord(raw: string | null | undefined): DistillRecord | null {
    if (!raw) return null;
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return null;
    }
    if (!parsed || typeof parsed !== 'object') return null;

    const source = parsed as Record<string, unknown>;
    const linesRaw = Array.isArray(source.lines) ? source.lines : [];
    const lines: DistillRecordLine[] = [];
    for (const item of linesRaw) {
        if (!item || typeof item !== 'object') continue;
        const line = item as Record<string, unknown>;
        const kind = line.kind as DistillLineKind;
        if (!DISTILL_LINE_KINDS.includes(kind)) continue;
        if (!Array.isArray(line.fields)) continue;
        lines.push({ kind, fields: line.fields.map((field) => String(field ?? '')) });
    }
    if (lines.length === 0) return null;

    const validationRaw = source.validation && typeof source.validation === 'object'
        ? source.validation as Record<string, unknown>
        : {};
    const toList = (value: unknown): string[] => (Array.isArray(value) ? value.map((item) => String(item ?? '')) : []);

    const volume = Number(source.volume);
    return {
        version: DISTILL_RECORD_VERSION,
        chapterName: typeof source.chapterName === 'string' ? source.chapterName : '',
        chapterNum: Number.isFinite(Number(source.chapterNum)) ? Number(source.chapterNum) : 0,
        ...(Number.isFinite(volume) && volume > 0 ? { volume } : {}),
        savedAt: typeof source.savedAt === 'string' ? source.savedAt : '',
        lines,
        validation: {
            errors: toList(validationRaw.errors),
            warnings: toList(validationRaw.warnings),
        },
    };
}

/**
 * 序列化侧车（2 空格缩进 + 末尾换行）。
 *
 * @param record - 侧车记录
 * @returns JSON 文本
 * @example
 * serializeDistillRecord({ ...record, version: 1 }).endsWith('\n') // true
 */
export function serializeDistillRecord(record: DistillRecord): string {
    const payload: DistillRecord = {
        version: DISTILL_RECORD_VERSION,
        chapterName: record.chapterName,
        chapterNum: record.chapterNum,
        ...(record.volume !== undefined ? { volume: record.volume } : {}),
        savedAt: record.savedAt,
        lines: record.lines,
        validation: record.validation,
    };
    return `${JSON.stringify(payload, null, 2)}\n`;
}
