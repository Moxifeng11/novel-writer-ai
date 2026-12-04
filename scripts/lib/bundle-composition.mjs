/**
 * bundle-composition.mjs — 构建产物体积归因的纯函数（供 scripts/analyze-bundle.mjs 与测试使用）
 *
 * 背景：check-bundle.mjs 只在产物体积相对基线增长超过 10% 时给 warning，
 * 但 warning 只说「main.js 涨了 700KB」，不说是谁涨的。排查时只能手工写一次性
 * esbuild metafile 脚本（每次都要重写）。本模块把归因逻辑固定下来：
 *   - summarizeMetafile()：按模块 / 按目录层统计 main.js 的 bytesInOutput 占比
 *   - parseLayer()：把模块路径收敛到 engine / ui / shared / i18n / services / domains / other
 *
 * 纯函数：不读文件、不跑构建，输入是 esbuild 的 metafile JSON 对象。
 */

/** 目录层识别顺序（先匹配到的优先，避免 ui/full-writer 被算进 other） */
const LAYERS = ['engine', 'ui', 'shared', 'i18n', 'services', 'domains', 'css', 'assets', 'scripts'];

/**
 * 把模块路径收敛到目录层。
 *
 * @param modulePath - esbuild metafile 里的 input 路径（相对仓根，正斜杠）
 * @returns 目录层名；顶层文件（main.ts / manifest.json 等）返回 'root'
 */
export function parseLayer(modulePath) {
    const normalized = String(modulePath ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
    const first = normalized.split('/')[0];
    if (!first || !normalized.includes('/')) return 'root';
    return LAYERS.includes(first) ? first : 'other';
}

/**
 * 从 esbuild metafile 汇总单入口产物的体积构成。
 *
 * @param metafile - esbuild.build({ metafile: true }) 返回的 metafile
 * @param options - { outputName?: 产物名（默认 main.js）, top?: 返回多少个模块（默认 20） }
 * @returns {{ outputName: string, totalBytes: number, moduleCount: number, topModules: Array<{ path: string, bytes: number, share: number }>, layers: Array<{ layer: string, bytes: number, share: number, modules: number }> }}
 */
export function summarizeMetafile(metafile, options = {}) {
    const outputName = options.outputName ?? 'main.js';
    const top = Number.isFinite(options.top) && options.top > 0 ? Math.floor(options.top) : 20;

    const outputs = metafile?.outputs ?? {};
    const outputKey = Object.keys(outputs).find(
        (key) => key.replace(/\\/g, '/').split('/').pop() === outputName,
    );
    if (!outputKey) {
        throw new Error(
            `metafile 里找不到产物 ${outputName}（已有：${Object.keys(outputs).join('、') || '无'}）`,
        );
    }

    const inputs = outputs[outputKey]?.inputs ?? {};
    const modules = Object.entries(inputs)
        .map(([modulePath, info]) => ({
            path: modulePath.replace(/\\/g, '/'),
            bytes: Number(info?.bytesInOutput ?? 0),
        }))
        .filter((m) => m.bytes > 0)
        .sort((a, b) => b.bytes - a.bytes);

    const totalBytes = modules.reduce((sum, m) => sum + m.bytes, 0);
    const shareOf = (bytes) => (totalBytes > 0 ? bytes / totalBytes : 0);

    const layerMap = new Map();
    for (const mod of modules) {
        const layer = parseLayer(mod.path);
        const entry = layerMap.get(layer) ?? { layer, bytes: 0, modules: 0 };
        entry.bytes += mod.bytes;
        entry.modules += 1;
        layerMap.set(layer, entry);
    }

    return {
        outputName,
        totalBytes,
        moduleCount: modules.length,
        topModules: modules.slice(0, top).map((m) => ({ ...m, share: shareOf(m.bytes) })),
        layers: [...layerMap.values()]
            .sort((a, b) => b.bytes - a.bytes)
            .map((entry) => ({ ...entry, share: shareOf(entry.bytes) })),
    };
}

/**
 * 把汇总结果格式化成可读报告行（脚本与测试共用，避免两处口径漂移）。
 *
 * @param summary - summarizeMetafile() 的返回值
 * @returns {string[]} 每行一个字符串
 */
export function formatComposition(summary) {
    const kb = (bytes) => `${(bytes / 1024).toFixed(0)} KB`;
    const pct = (share) => `${(share * 100).toFixed(2)}%`;
    const lines = [
        `产物 ${summary.outputName}: ${kb(summary.totalBytes)} / ${summary.moduleCount} 个模块`,
        '',
        'Top 模块：',
    ];
    summary.topModules.forEach((mod, index) => {
        lines.push(
            `  ${String(index + 1).padStart(2, ' ')}. ${kb(mod.bytes).padStart(9)}  ${pct(mod.share).padStart(7)}  ${mod.path}`,
        );
    });
    lines.push('', '按目录层：');
    for (const layer of summary.layers) {
        lines.push(
            `  ${layer.layer.padEnd(10)} ${kb(layer.bytes).padStart(9)}  ${pct(layer.share).padStart(7)}  (${layer.modules} 个模块)`,
        );
    }
    return lines;
}
