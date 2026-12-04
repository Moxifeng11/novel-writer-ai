/** bundle-composition.mjs 的类型声明（scripts/lib/*.mjs 同名 .d.mts 约定） */

export interface BundleModule {
    /** 模块路径（相对仓根，正斜杠） */
    path: string;
    /** 该模块贡献到产物里的字节数 */
    bytes: number;
}

export interface BundleModuleWithShare extends BundleModule {
    /** 占产物总字节的比例（0-1） */
    share: number;
}

export interface BundleLayer {
    /** 目录层名（engine / ui / shared / i18n / services / domains / other / root） */
    layer: string;
    /** 该层总字节数 */
    bytes: number;
    /** 该层占产物总字节的比例（0-1） */
    share: number;
    /** 该层模块数 */
    modules: number;
}

export interface BundleComposition {
    /** 产物文件名，如 main.js */
    outputName: string;
    /** 产物里所有模块的总字节数（bytesInOutput 之和） */
    totalBytes: number;
    /** 模块数 */
    moduleCount: number;
    /** 按字节数降序的 top N 模块 */
    topModules: BundleModuleWithShare[];
    /** 按字节数降序的目录层汇总 */
    layers: BundleLayer[];
}

export function parseLayer(modulePath: unknown): string;

export function summarizeMetafile(
    metafile: unknown,
    options?: { outputName?: string; top?: number },
): BundleComposition;

export function formatComposition(summary: BundleComposition): string[];
