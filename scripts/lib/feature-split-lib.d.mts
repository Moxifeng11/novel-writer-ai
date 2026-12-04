/**
 * feature-split-lib.d.mts — `scripts/lib/feature-split-lib.mjs` 的类型声明
 *
 * 供 tests/unit/scripts 下的 TS 测试直接 import .mjs 时使用（tsc --noEmit 需要）。
 */

/** 一处检测点：1-based 行号 + trim 后的整行文本 */
export interface SplitSite {
    line: number;
    text: string;
}

/** 未走通道的检测点（逐处计数用） */
export interface SplitSiteReport {
    file: string;
    line: number;
    snippet: string;
}

/** 逐处豁免登记 */
export interface SiteExemptEntry {
    file: string;
    snippet: string;
    reason: string;
}

/** 能力族定义（脚本侧提供 does/channel/exempt/siteExempt/siteWindow） */
export interface CapabilityFamily {
    id: string;
    title: string;
    does: RegExp;
    channel: RegExp;
    exempt?: Record<string, string>;
    siteExempt?: SiteExemptEntry[];
    siteWindow?: number;
}

/** analyzeFamily 的返回 */
export interface FamilyAnalysis {
    members: string[];
    splitSites: SplitSiteReport[];
    exemptedSiteCount: number;
    exemptFileCount: number;
    stale: Array<SiteExemptEntry & { entryIndex: number; reason: string }>;
}

/** 在源码里找出正则的每一处命中（含行号与整行文本） */
export declare function findSites(source: string, regex: RegExp): SplitSite[];

/** 检测点到最近 channel 命中的行距；无 channel 返回 Infinity */
export declare function nearestChannelDistance(siteLine: number, channelLines: number[]): number;

/** 解析逐处豁免登记（文件 → 行号 → 登记下标），并找出过期项 */
export declare function buildSiteExemptions(
    sources: Map<string, string>,
    entries: SiteExemptEntry[],
): { byFile: Map<string, Map<number, number>>; stale: Array<SiteExemptEntry & { entryIndex: number; reason: string }>; entries: SiteExemptEntry[] };

/** 分析一个能力族：成员、未走通道的处、逐处豁免处数、过期豁免 */
export declare function analyzeFamily(input: { sources: Map<string, string>; family: CapabilityFamily }): FamilyAnalysis;
