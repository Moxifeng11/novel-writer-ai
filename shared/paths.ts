/**
 * paths.ts — 项目内标准路径构建函数 (v4.0)
 *
 * 目的：消除硬编码路径拼接，项目结构变更时只需修改本文件。
 *
 * v4.0 变更：
 * - 设定库/文笔风格 从根目录移入 01-世界架构/
 * - 章节结构从 第X卷/第X章/*.md 改为 正文/ + 步骤结果/ 双目录
 * - 分卷大纲改为按卷归档 分卷大纲/第X卷_分卷大纲.md
 * - 模板已升级为 v4.0（去 _v4 后缀）
 * - 同人设定库 99- → 05-
 *
 * ⚠️ 平台适配说明：
 * - 纯路径函数（pjProjectMeta, pjCharsDir 等）：无平台依赖，全项目通用
 * - 以下函数是平台适配层，专门封装 Obsidian 特殊行为：
 *   - readProjectMeta(): 封装点文件读取（.project 是点文件，vault API 读不到，需用 adapter）
 *   - isProjectFolder(): 封装项目目录检测
 *   这些函数保留在 paths.ts 中作为平台适配层，但应尽量减少使用。
 */

// ============================================================
// 1. 项目元数据
// ============================================================
/**
 * pjProjectMeta：返回路径 ``${project}/.project``。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault 相对路径
 */
export function pjProjectMeta(project: string) { return `${project}/.project`; }
/**
 * pjConfig：返回路径 ``${project}/config``。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault 相对路径
 */
export function pjConfig(project: string) { return `${project}/config`; }

// ------------------------------------------------------------
// v31: `.project` 是点文件，Obsidian 不会把点文件纳入 vault 索引，
// 因此 `app.vault.getAbstractFileByPath('xxx/.project')` 恒为 null，
// 进而 `vault.read` 无法读取，导致题材/类型/同人策略等元数据全部静默丢失。
// 统一改走 adapter（直接读底层文件系统），下列助手集中封装这一行为。
// ------------------------------------------------------------

/**
 * 读取 `.project` 原始内容；点文件需走 adapter，读不到返回 null
 *
 * @param app - Obsidian 应用实例
 * @param project - 项目（路径或对象）
  * @returns 文本结果 或 null
 */
export async function readProjectMeta(
    app: { vault: { adapter: { exists(p: string): Promise<boolean>; read(p: string): Promise<string> } } },
    project: string,
): Promise<string | null> {
    const path = pjProjectMeta(project);
    try {
        if (!(await app.vault.adapter.exists(path))) return null;
        return await app.vault.adapter.read(path);
    } catch {
        return null;
    }
}

/**
 * 写入 `.project` 原始内容（点文件必须走 adapter，不能用 vault.modify/create）。
 *
 * `vault.create` 对已存在的点文件会抛错（或按未索引判断而覆盖），
 * `vault.modify` 需要先拿到 TFile——而点文件永远拿不到。
 * 所以「改 `.project`」只有 adapter 一条正路。
 *
 * @param app - Obsidian 应用实例
 * @param project - 项目（路径或对象）
 * @param content - 新内容
 * @returns 是否写入成功
 */
export async function writeProjectMeta(
    app: { vault: { adapter: { write(p: string, data: string): Promise<void> } } },
    project: string,
    content: string,
): Promise<boolean> {
    try {
        // write-entry-allow: .project 是点文件，不在 vault 索引内，vault.create/modify 都不可用，只能走 adapter
        await app.vault.adapter.write(pjProjectMeta(project), content);
        return true;
    } catch {
        return false;
    }
}

/**
 * 同步判断「目录存在」——注意它不校验项目身份。
 *
 * @deprecated 项目发现/身份判断请用 `shared/project-catalog.ts#isProjectDirectory`；
 * 本函数只回答「这个路径是不是一个已索引目录」，会把删除残留的章节目录也算存在。
 *
 * @param app - Obsidian 应用实例
 * @param project - 项目（路径或对象）
 * @returns 是否成功
 */
export function isProjectFolder(
    app: { vault: { getAbstractFileByPath(p: string): unknown } },
    project: string,
): boolean {
    return app.vault.getAbstractFileByPath(project) != null;
}
/** v4.0 相对子目录常量（项目名之下的相对路径，供需要 relative folder 的 API 复用） */
export const SUBDIR_WORLD_ARCH = '01-世界架构';
/**
 * 路径常量 SUBDIR_CHARS：``${SUBDIR_WORLD_ARCH}/人物``。
 */
export const SUBDIR_CHARS = `${SUBDIR_WORLD_ARCH}/人物`;
/**
 * 路径常量 SUBDIR_LOCS：``${SUBDIR_WORLD_ARCH}/地点``。
 */
export const SUBDIR_LOCS = `${SUBDIR_WORLD_ARCH}/地点`;
/**
 * 路径常量 SUBDIR_FACTIONS：``${SUBDIR_WORLD_ARCH}/势力``。
 */
export const SUBDIR_FACTIONS = `${SUBDIR_WORLD_ARCH}/势力`;
/**
 * 路径常量 SUBDIR_ITEMS：``${SUBDIR_WORLD_ARCH}/物品功法``。
 */
export const SUBDIR_ITEMS = `${SUBDIR_WORLD_ARCH}/物品功法`;
/**
 * 路径常量 SUBDIR_WORLDVIEW_FILE：``${SUBDIR_WORLD_ARCH}/世界观总览.md``。
 */
export const SUBDIR_WORLDVIEW_FILE = `${SUBDIR_WORLD_ARCH}/世界观总览.md`;
/**
 * 路径常量 SUBDIR_SETTING_LIB_FILE：``${SUBDIR_WORLD_ARCH}/设定库.md``。
 */
export const SUBDIR_SETTING_LIB_FILE = `${SUBDIR_WORLD_ARCH}/设定库.md`;
/**
 * 路径常量 SUBDIR_WRITING_STYLE_FILE：``${SUBDIR_WORLD_ARCH}/文笔风格.md``。
 */
export const SUBDIR_WRITING_STYLE_FILE = `${SUBDIR_WORLD_ARCH}/文笔风格.md`;

/**
 * pjWorldview：返回路径 ``${project}/${SUBDIR_WORLDVIEW_FILE}``。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault 相对路径
 */
export function pjWorldview(project: string) { return `${project}/${SUBDIR_WORLDVIEW_FILE}`; }
/**
 * v4.0: 设定库移入 01-世界架构/
 *
 * @param project - 项目（路径或对象）
 */
export function pjSettingLib(project: string) { return `${project}/${SUBDIR_SETTING_LIB_FILE}`; }
/**
 * v4.0: 文笔风格移入 01-世界架构/
 *
 * @param project - 项目（路径或对象）
 */
export function pjWritingStyle(project: string) { return `${project}/${SUBDIR_WRITING_STYLE_FILE}`; }
/** 写作规则在 00-系统模板/，项目创建时复制 */
/**
 * 从文件路径解析项目根（P1-4）。
 *
 * 旧实现取路径首段：`长篇小说/书名/...` → `长篇小说`，而缓存键用完整项目路径，
 * 失效永不命中（只能等 TTL）。这里优先在已知项目键里做最长前缀匹配，找不到才退回首段。
 * @param filePath - 文件路径
 * @param candidates - 候选
  * @returns 文本结果 或 null
 */
export function matchProjectFromPath(filePath: string, candidates: Iterable<string>): string | null {
    const path = String(filePath || '').split('\\').join('/');
    if (!path) return null;
    let best = '';
    for (const candidate of candidates) {
        const project = String(candidate || '').trim();
        if (!project) continue;
        if (project.length <= best.length) continue;
        if (path === project || path.startsWith(`${project}/`)) best = project;
    }
    if (best) return best;
    const first = path.split('/')[0];
    return first || null;
}

/**
 * pjWritingRules：返回路径 ``${project}/00-系统模板/写作规则.md``。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault 相对路径
 */
export function pjWritingRules(project: string) { return `${project}/00-系统模板/写作规则.md`; }
/**
 * 弱/强写作对照库
 *
 * @param project - 项目（路径或对象）
 */
export function pjContrastLibrary(project: string) { return `${project}/00-系统模板/写作对照库.md`; }
/**
 * 角色弧线表
 *
 * @param project - 项目（路径或对象）
 */
export function pjCharacterArcTable(project: string) { return `${project}/${SUBDIR_WORLD_ARCH}/角色弧线.md`; }

// ============================================================
// 3. 实体
// ============================================================

/** 单段文件名安全上限（UTF-8 字节）；给 `-xxxxxxxx.md` 与目录路径留余量 */
export const SAFE_NAME_MAX_BYTES = 180;

const NAME_HASH_BYTES = 9; // '-' + 8 位十六进制

/** FNV-1a 32 位十六进制（稳定短哈希） */
function nameHash8(text: string): string {
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, '0');
}

/** 按 UTF-8 字节截断，不切断代理对/emoji；去掉 Windows 尾点/尾空格 */
function truncateToUtf8Bytes(text: string, maxBytes: number): string {
    const encoder = new TextEncoder();
    let bytes = 0;
    let out = '';
    for (const ch of text) {
        const size = encoder.encode(ch).length;
        if (bytes + size > maxBytes) break;
        out += ch;
        bytes += size;
    }
    return out.replace(/[. ]+$/, '');
}

/**
 * 净化用户/AI 提供的名称段，防止路径穿越与非法文件名（技术审计 F5）。
 *
 * 规则：
 * - 剥离控制字符与两侧空白
 * - 路径分隔符等文件系统非法字符（\\ / : * ? " < > |）替换为 _
 * - 剥离首尾的 `.`（消除 `..` 段，杜绝 `../` 逃逸出 vault 与 Windows 尾点问题）
 * - 净化后为空时返回 '未命名'，保证调用方恒拿到可用相对段
 *
 * 例：`../../evil` → `_.._evil`；`C:\x` → `C__x`；`林晚舟` → `林晚舟`。
 * @param name - 名称
 * @returns 文本结果
 */
export function sanitizeName(name: string): string {
    const cleaned = name
        .normalize('NFC')
        // eslint-disable-next-line no-control-regex -- 文件名清理必须移除控制字符
        .replace(/[\u0000-\u001f\u007f]/g, '')
        .replace(/[\\/:*?"<>|]/g, '_')
        .trim()
        .replace(/^\.+/, '')
        .replace(/\.+$/, '');
    if (!cleaned) return '未命名';
    // Windows 把 CON/NUL/COM1 等当设备名（带扩展名也成立），写成 `Null.md` 会失败
    const winReserved = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;
    let safe = winReserved.test(cleaned) ? `${cleaned}_` : cleaned;

    // 超长名截断 + 稳定哈希：macOS/Linux 单段 255 字节，中文长名很容易超；
    // 哈希输入先小写，保证大小写变体得到同一规范键（配合大小写不敏感查重）。
    if (new TextEncoder().encode(safe).length > SAFE_NAME_MAX_BYTES) {
        const hash = nameHash8(cleaned.toLowerCase());
        safe = `${truncateToUtf8Bytes(safe, SAFE_NAME_MAX_BYTES - NAME_HASH_BYTES)}-${hash}`;
    }
    return safe;
}

/**
 * pjCharsDir：返回路径 ``${project}/${SUBDIR_CHARS}``。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault 相对路径
 */
export function pjCharsDir(project: string) { return `${project}/${SUBDIR_CHARS}`; }
/**
 * pjLocsDir：返回路径 ``${project}/${SUBDIR_LOCS}``。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault 相对路径
 */
export function pjLocsDir(project: string) { return `${project}/${SUBDIR_LOCS}`; }
/**
 * pjFactionsDir：返回路径 ``${project}/${SUBDIR_FACTIONS}``。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault 相对路径
 */
export function pjFactionsDir(project: string) { return `${project}/${SUBDIR_FACTIONS}`; }
/**
 * pjItemsDir：返回路径 ``${project}/${SUBDIR_ITEMS}``。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault 相对路径
 */
export function pjItemsDir(project: string) { return `${project}/${SUBDIR_ITEMS}`; }
/**
 * pjCharFile：返回路径 ``${project}/${SUBDIR_CHARS}/${sanitizeName(name)}.md``。
 *
 * @param project - 项目路径
 * @param name - 实体名
 * @returns 拼接后的 vault 相对路径
 */
export function pjCharFile(project: string, name: string) { return `${project}/${SUBDIR_CHARS}/${sanitizeName(name)}.md`; }
/**
 * pjLocFile：返回路径 ``${project}/${SUBDIR_LOCS}/${sanitizeName(name)}.md``。
 *
 * @param project - 项目路径
 * @param name - 实体名
 * @returns 拼接后的 vault 相对路径
 */
export function pjLocFile(project: string, name: string) { return `${project}/${SUBDIR_LOCS}/${sanitizeName(name)}.md`; }
/**
 * pjFactionFile：返回路径 ``${project}/${SUBDIR_FACTIONS}/${sanitizeName(name)}.md``。
 *
 * @param project - 项目路径
 * @param name - 实体名
 * @returns 拼接后的 vault 相对路径
 */
export function pjFactionFile(project: string, name: string) { return `${project}/${SUBDIR_FACTIONS}/${sanitizeName(name)}.md`; }
/**
 * pjItemFile：返回路径 ``${project}/${SUBDIR_ITEMS}/${sanitizeName(name)}.md``。
 *
 * @param project - 项目路径
 * @param name - 实体名
 * @returns 拼接后的 vault 相对路径
 */
export function pjItemFile(project: string, name: string) { return `${project}/${SUBDIR_ITEMS}/${sanitizeName(name)}.md`; }

// ============================================================
// 4. 大纲 / 章节 (v4.0 重构)
// ============================================================

/**
 * 大纲章节根目录
 *
 * @param project - 项目（路径或对象）
 */
export function pjOutlineDir(project: string) { return `${project}/03-大纲与章节`; }

// ---- 4a. 正文 ----
/**
 * 某卷正文目录
 *
 * @param project - 项目（路径或对象）
 * @param volN - 卷编号
 */
export function pjBodyDir(project: string, volN: number) { return `${project}/03-大纲与章节/正文/第${volN}卷`; }
/**
 * 某章正文文件
 *
 * @param project - 项目（路径或对象）
 * @param volN - 卷编号
 * @param chapN - 章号
 */
export function pjBodyFile(project: string, volN: number, chapN: number) { return `${pjBodyDir(project, volN)}/第${chapN}章_正文.md`; }

/**
 * 章号 → 展示名（第N章）。
 *
 * 放 shared 供 ui 层复用：ui/** 有中文棘轮，直接拼「第N章」会新增字面量。
 * @param chapterNum - 章号
 * @returns 展示名
 */
export function chapterDisplayName(chapterNum: number): string {
    return `第${chapterNum}章`;
}

/** 蒸馏人读清单后缀（与正文同目录） */
const DISTILL_CHECKLIST_SUFFIX = '.蒸馏回流待确认.md';
/** 蒸馏机器侧车后缀（与正文同目录；供「一键应用」消费） */
const DISTILL_RECORD_SUFFIX = '.蒸馏回流.json';
/** 蒸馏状态后缀（与正文同目录；记录哈希/状态/失败原因） */
const DISTILL_STATE_SUFFIX = '.蒸馏状态.json';

/**
 * 正文对应的蒸馏人读清单路径：`第N章_正文.md` → `第N章_正文.蒸馏回流待确认.md`。
 *
 * @param bodyPath - 正文路径
 * @returns 清单路径
 * @example
 * distillChecklistPathForBody('书/正文/第1章_正文.md') // '书/正文/第1章_正文.蒸馏回流待确认.md'
 */
export function distillChecklistPathForBody(bodyPath: string) { return bodyPath.replace(/\.md$/, DISTILL_CHECKLIST_SUFFIX); }

/**
 * 正文对应的蒸馏机器侧车路径：`第N章_正文.md` → `第N章_正文.蒸馏回流.json`。
 *
 * @param bodyPath - 正文路径
 * @returns 侧车路径
 * @example
 * distillRecordPathForBody('书/正文/第1章_正文.md') // '书/正文/第1章_正文.蒸馏回流.json'
 */
export function distillRecordPathForBody(bodyPath: string) { return bodyPath.replace(/\.md$/, DISTILL_RECORD_SUFFIX); }

/**
 * 正文对应的蒸馏状态路径：`第N章_正文.md` → `第N章_正文.蒸馏状态.json`。
 *
 * @param bodyPath - 正文路径
 * @returns 状态文件路径
 * @example
 * distillStatePathForBody('书/正文/第1章_正文.md') // '书/正文/第1章_正文.蒸馏状态.json'
 */
export function distillStatePathForBody(bodyPath: string) { return bodyPath.replace(/\.md$/, DISTILL_STATE_SUFFIX); }

/**
 * 从正文/清单/侧车/状态路径反推蒸馏状态路径。
 *
 * @param path - 当前文件路径
 * @returns 状态路径或 null
 * @example
 * resolveDistillStatePath('书/正文/第1章_正文.蒸馏回流待确认.md') // '书/正文/第1章_正文.蒸馏状态.json'
 */
export function resolveDistillStatePath(path: string): string | null {
    const text = String(path ?? '');
    if (text.endsWith(DISTILL_STATE_SUFFIX)) return text;
    if (text.endsWith(DISTILL_RECORD_SUFFIX)) return `${text.slice(0, -DISTILL_RECORD_SUFFIX.length)}${DISTILL_STATE_SUFFIX}`;
    if (text.endsWith(DISTILL_CHECKLIST_SUFFIX)) return `${text.slice(0, -DISTILL_CHECKLIST_SUFFIX.length)}${DISTILL_STATE_SUFFIX}`;
    if (text.endsWith('.md')) return distillStatePathForBody(text);
    return null;
}

/**
 * 从任意蒸馏产物/正文路径反推机器侧车路径。
 *
 * 支持三种输入：正文 `.md`、人读清单 `.蒸馏回流待确认.md`、侧车本身。
 * 其他路径返回 null（命令调用方按「不是章节文件」提示）。
 *
 * @param path - 当前文件路径
 * @returns 侧车路径或 null
 * @example
 * resolveDistillRecordPath('书/正文/第1章_正文.蒸馏回流待确认.md') // '书/正文/第1章_正文.蒸馏回流.json'
 */
export function resolveDistillRecordPath(path: string): string | null {
    const text = String(path ?? '');
    if (text.endsWith(DISTILL_RECORD_SUFFIX)) return text;
    if (text.endsWith(DISTILL_CHECKLIST_SUFFIX)) {
        return `${text.slice(0, -DISTILL_CHECKLIST_SUFFIX.length)}${DISTILL_RECORD_SUFFIX}`;
    }
    if (text.endsWith('.md')) return distillRecordPathForBody(text);
    return null;
}

// ---- 4b. 步骤结果 ----
/**
 * 某章步骤结果目录
 *
 * @param project - 项目（路径或对象）
 * @param volN - 卷编号
 * @param chapN - 章号
 */
export function pjStepDir(project: string, volN: number, chapN: number) { return `${project}/03-大纲与章节/步骤结果/第${volN}卷/第${chapN}章`; }
/**
 * 某章的某步骤文件（匹配元文件命名：第X章_类型.md）
 *
 * @param project - 项目（路径或对象）
 * @param volN - 卷编号
 * @param chapN - 章号
 * @param stepType - 步骤类型
 */
export function pjStepFile(project: string, volN: number, chapN: number, stepType: string) { return `${pjStepDir(project, volN, chapN)}/第${chapN}章_${stepType}.md`; }

// ---- 4c. 分卷大纲 ----
/**
 * 分卷大纲目录
 *
 * @param project - 项目（路径或对象）
 */
export function pjVolumeOutlineDir(project: string) { return `${project}/03-大纲与章节/分卷大纲`; }

/**
 * 按卷归档的分卷大纲文件名后缀（v4.0：`第N卷_分卷大纲.md`）。
 *
 * 全仓只此一处定义；扫描卷文件时统一用 {@link isVolumeOutlineFileName}，
 * 不要再各写 `name.endsWith('_分卷大纲.md')`。
 *
 * @example
 * ```ts
 * pjVolumeOutlineFile('《示例》', 2).endsWith(VOLUME_OUTLINE_SUFFIX); // true
 * ```
 */
export const VOLUME_OUTLINE_SUFFIX = '_分卷大纲.md';

/**
 * 判断文件名是否为分卷大纲卷文件（只看文件名，不判断所在目录）。
 *
 * @param name - 文件名（TFile.name）
 * @returns 是分卷大纲卷文件返回 true
 *
 * @example
 * ```ts
 * isVolumeOutlineFileName('第2卷_分卷大纲.md'); // true
 * isVolumeOutlineFileName('分卷大纲.md');        // false（旧版单文件）
 * ```
 */
export function isVolumeOutlineFileName(name: string): boolean { return name.endsWith(VOLUME_OUTLINE_SUFFIX); }

/**
 * 从分卷大纲文件名解析卷号（`第N卷_分卷大纲.md` → N）。
 *
 * @param name - 文件名（TFile.name）
 * @returns 卷号；不是卷文件或无法解析时返回 0
 *
 * @example
 * ```ts
 * volumeNumberFromOutlineName('第3卷_分卷大纲.md'); // 3
 * volumeNumberFromOutlineName('第3卷_正文.md');     // 0
 * ```
 */
export function volumeNumberFromOutlineName(name: string): number {
    if (!isVolumeOutlineFileName(name)) return 0;
    const m = name.match(/^第(\d+)卷/);
    const n = m ? parseInt(m[1], 10) : 0;
    return Number.isFinite(n) ? n : 0;
}

/**
 * 某卷分卷大纲文件
 *
 * @param project - 项目（路径或对象）
 * @param volN - 卷编号
 */
export function pjVolumeOutlineFile(project: string, volN: number) { return `${pjVolumeOutlineDir(project)}/第${volN}卷${VOLUME_OUTLINE_SUFFIX}`; }

/**
 * 卷目录（正文+步骤结果的父级概念，用于扫描）
 *
 * @param project - 项目（路径或对象）
 * @param n - 编号
 */
export function pjVolumeDir(project: string, n: number) { return `${project}/03-大纲与章节/正文/第${n}卷`; }

// ---- 旧路径（v4.0 废弃，0 调用者，待 Batch-E 移除） ----

// ============================================================
// 5. 时间线 / 伏笔
// ============================================================
/**
 * pjTimelineDir：返回路径 ``${project}/02-时间线与伏笔``。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault 相对路径
 */
export function pjTimelineDir(project: string) { return `${project}/02-时间线与伏笔`; }
/**
 * pjForeshadowDB：返回路径 ``${project}/02-时间线与伏笔/伏笔库.md``。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault 相对路径
 */
export function pjForeshadowDB(project: string) { return `${project}/02-时间线与伏笔/伏笔库.md`; }
/**
 * 承诺/谜团账本
 *
 * @param project - 项目（路径或对象）
 */
export function pjPromiseLedger(project: string) { return `${project}/02-时间线与伏笔/承诺账本.md`; }
/**
 * pjForeshadowTracker：返回路径 ``${project}/04-项目总控/伏笔追踪.md``。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault 相对路径
 */
export function pjForeshadowTracker(project: string) { return `${project}/04-项目总控/伏笔追踪.md`; }
/**
 * pjTimelineBoard：返回路径 ``${project}/02-时间线与伏笔/时间线看板.md``。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault 相对路径
 */
export function pjTimelineBoard(project: string) { return `${project}/02-时间线与伏笔/时间线看板.md`; }
/**
 * pjMemoryShardsDir：返回路径 ``${project}/02-时间线与伏笔/记忆碎片``。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault 相对路径
 */
export function pjMemoryShardsDir(project: string) { return `${project}/02-时间线与伏笔/记忆碎片`; }

// ============================================================
// 5.1 故事台账 / 剧情记忆 / 诊断
// ============================================================

/**
 * 故事台账目录（关联索引独立落盘，不再写进伏笔库/时间线看板）
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault 相对路径
 */
export function pjStoryLedgerDir(project: string) { return `${project}/04-项目总控/故事台账`; }

/**
 * 故事台账关联索引文件
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault 相对路径
 */
export function pjStoryLedgerIndex(project: string) { return `${pjStoryLedgerDir(project)}/关联索引.md`; }

/**
 * 剧情记忆（章节摘要）目录
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault 相对路径
 */
export function pjChapterDigestDir(project: string) { return `${project}/04-项目总控/剧情记忆`; }

/**
 * 章节摘要文件
 *
 * @param project - 项目路径
 * @param chapterKey - 章名（第N章）
 * @returns 拼接后的 vault 相对路径
 */
export function pjChapterDigestFile(project: string, chapterKey: string) { return `${pjChapterDigestDir(project)}/${sanitizeName(chapterKey)}_摘要.md`; }

/**
 * 场景到访账本（SC → 地图消费链的派生数据）。
 *
 * 与剧情记忆同目录：记录主角实际到访的地点与章号，供地图视图与正文上下文消费。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault 相对路径
 */
export function pjSceneVisitLedgerFile(project: string) { return `${pjChapterDigestDir(project)}/场景到访.json`; }

/**
 * 章节时间轴账本（跨章链式校验的派生数据）。
 *
 * 与剧情记忆同目录：它属于「故事记忆」而不是权威数据表；丢失后可从
 * 各章 `.蒸馏回流待确认.md` 重建，不应阻断正文落盘。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault 相对路径
 */
export function pjTimelineLedgerFile(project: string) { return `${pjChapterDigestDir(project)}/时间轴链.json`; }

/**
 * 一致性审核数据目录。
 *
 * 放在「04-项目总控」下与剧情记忆并列：这些是**审核产物**（断言/矛盾），
 * 用户应当能看见并排查，因此不用隐藏目录。
 *
 * @param project - 项目路径
 * @returns 目录路径
 */
export function pjConsistencyDir(project: string) { return `${project}/04-项目总控/一致性审核`; }

/**
 * 断言库文件（跨章累积的可比较事实）。
 *
 * @param project - 项目路径
 * @returns 文件路径
 */
export function pjAssertionsFile(project: string) { return `${pjConsistencyDir(project)}/断言.json`; }

/**
 * 矛盾报告文件（含证据链）。
 *
 * @param project - 项目路径
 * @returns 文件路径
 */
export function pjContradictionsFile(project: string) { return `${pjConsistencyDir(project)}/矛盾.json`; }

/**
 * 事实库文件（结构化事实的唯一持久源，v4.89 P0）。
 *
 * 权威序：正文 > 事实库 > 章节摘要。可人工修正，重跑审核即生效。
 *
 * @param project - 项目路径
 * @returns 文件路径
 */
/**
 * 项目索引文件路径（索引与全文分离：列表/候选只读它）。
 *
 * @param project - 项目路径
 * @returns vault 相对路径
 */
/**
 * 文件事务日志目录（暂存/提交/回滚用）。
 *
 * @param project - 项目路径
 * @returns vault 相对路径
 */
/**
 * 规划画布文件路径（事件节点 + 连线，节点不是章节）。
 *
 * @param project - 项目路径
 * @returns vault 相对路径
 */
/**
 * 设定实体图文件路径（关系边；卡片正文仍在 Markdown）。
 *
 * @param project - 项目路径
 * @returns vault 相对路径
 */
/**
 * 会话预设快照目录（每个会话一份，首次采用后固化）。
 *
 * @param project - 项目路径
 * @returns vault 相对路径
 */
export function pjSessionPresetDir(project: string) { return `${project}/04-项目总控/会话预设`; }

/**
 * pjMemoryGraphFile 对应的 vault 相对路径。
 *
 * @param project - 项目路径
 * @returns vault 相对路径
 */
/**
 * 设定图历史快照目录。
 *
 * @param project - 项目路径
 * @returns vault 相对路径
 */
/**
 * 计划文档目录。
 *
 * @param project - 项目路径
 * @returns vault 相对路径
 */
export function pjPlanDir(project: string) { return `${project}/04-项目总控/plan`; }

/**
 * 规格文档目录。
 *
 * @param project - 项目路径
 * @returns vault 相对路径
 */
/**
 * 附件目录。
 *
 * @param project - 项目路径
 * @returns vault 相对路径
 */
export function pjAttachmentDir(project: string) { return `${project}/04-项目总控/附件`; }

/**
 * pjSpecDir 对应的 vault 相对路径。
 *
 * @param project - 项目路径
 * @returns vault 相对路径
 */
export function pjSpecDir(project: string) { return `${project}/04-项目总控/spec`; }

/**
 * 设定图历史快照目录。
 *
 * @param project - 项目路径
 * @returns vault 相对路径
 */
export function pjMemoryHistoryDir(project: string) { return `${project}/04-项目总控/设定图/历史`; }

/**
 * 设定图关系文件路径（关系边；卡片正文仍在 Markdown）。
 *
 * @param project - 项目路径
 * @returns vault 相对路径
 */
export function pjMemoryGraphFile(project: string) { return `${project}/04-项目总控/设定图/关系.json`; }

/**
 * 规划画布文件路径（事件节点 + 连线）。
 *
 * @param project - 项目路径
 * @returns vault 相对路径
 */
export function pjPlanningCanvasFile(project: string) { return `${project}/04-项目总控/规划/画布.json`; }

/**
 * 文件事务日志目录（暂存/提交/回滚）。
 *
 * @param project - 项目路径
 * @returns vault 相对路径
 */
export function pjTxDir(project: string) { return `${project}/04-项目总控/事务`; }

/**
 * 项目索引文件路径（列表/候选只读它，正文按需单读）。
 *
 * @param project - 项目路径
 * @returns vault 相对路径
 */
export function pjIndexFile(project: string) { return `${project}/04-项目总控/索引.json`; }

/**
 * 事实库文件路径（一致性审核的「主体·谓词=值」结构化事实）。
 *
 * @param project - 项目路径
 * @returns vault 相对路径
 */
export function pjFactStoreFile(project: string) { return `${pjConsistencyDir(project)}/事实库.json`; }

/**
 * 关系变更待确认队列
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault 相对路径
 */
export function pjRelationChangeQueue(project: string) { return `${project}/04-项目总控/待确认/关系变更.md`; }

/**
 * 故事一致性诊断报告（图谱兜底，只读校验输出）
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault 相对路径
 */
export function pjGraphDiagnosticReport(project: string) { return `${project}/04-项目总控/诊断/故事一致性报告.md`; }

// ============================================================
// 6. 封面
// ============================================================
/**
 * pjCoverDir：返回路径 ``${project}/封面``。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault 相对路径
 */
export function pjCoverDir(project: string) { return `${project}/封面`; }
/**
 * pjCoverFile：返回路径 ``${project}/封面/cover.${ext}``。
 *
 * @param project - 项目路径
 * @param ext - 扩展名
 * @returns 拼接后的 vault 相对路径
 */
export function pjCoverFile(project: string, ext: string) { return `${project}/封面/cover.${ext}`; }

// ============================================================
// 7. 模板 (v4.0 升级)
// ============================================================
/**
 * 路径常量 PJ_META_DIR：`'元文件'`（vault 级元文件根目录）。
 *
 * 供「元文件备份 / 只读保护」等需要拼绝对路径的场景使用，
 * 避免各处硬编码中文目录名（UI 中文棘轮会把字面量计入）。
 */
export const PJ_META_DIR = '元文件';
/**
 * 路径常量 PJ_TEMPLATE_DIR：`'元文件/00-系统模板'`。
 */
export const PJ_TEMPLATE_DIR = '元文件/00-系统模板';
/**
 * 路径常量 PJ_WORLD_ARCH_DIR：`'元文件/01-世界架构'`。
 */
export const PJ_WORLD_ARCH_DIR = '元文件/01-世界架构';
/**
 * 路径常量 PJ_TIMELINE_DIR：`'元文件/02-时间线与伏笔'`。
 */
export const PJ_TIMELINE_DIR = '元文件/02-时间线与伏笔';
/**
 * 路径常量 PJ_OUTLINE_DIR：`'元文件/03-大纲与章节'`。
 */
export const PJ_OUTLINE_DIR = '元文件/03-大纲与章节';
/**
 * 路径常量 PJ_CONTROL_DIR：`'元文件/04-项目总控'`。
 */
export const PJ_CONTROL_DIR = '元文件/04-项目总控';
/**
 * 路径常量 PJ_FANFIC_DIR：`'元文件/05-同人设定库'`。
 */
export const PJ_FANFIC_DIR = '元文件/05-同人设定库';
/**
 * 旧版模板路径（兼容保留）。
 *
 * @legacy 内置模板仍用这些路径定位系统模板文件（见 engine/template-service.ts 的
 * TEMPLATE_PATH_MAP），只是命名沿用旧称，不计划移除。
 *
 * @returns 模板文件路径
 */
export function pjCharTemplate() { return `${PJ_TEMPLATE_DIR}/人物模板.md`; }
/**
 * 旧版模板路径（兼容保留）。
 *
 * @legacy 内置模板仍用这些路径定位系统模板文件（见 engine/template-service.ts 的
 * TEMPLATE_PATH_MAP），只是命名沿用旧称，不计划移除。
 *
 * @returns 模板文件路径
 */
export function pjLocTemplate() { return `${PJ_TEMPLATE_DIR}/地点模板.md`; }
/**
 * 旧版模板路径（兼容保留）。
 *
 * @legacy 内置模板仍用这些路径定位系统模板文件（见 engine/template-service.ts 的
 * TEMPLATE_PATH_MAP），只是命名沿用旧称，不计划移除。
 *
 * @returns 模板文件路径
 */
export function pjFactionTemplate() { return `${PJ_TEMPLATE_DIR}/势力模板.md`; }
/**
 * 旧版模板路径（兼容保留）。
 *
 * @legacy 内置模板仍用这些路径定位系统模板文件（见 engine/template-service.ts 的
 * TEMPLATE_PATH_MAP），只是命名沿用旧称，不计划移除。
 *
 * @returns 模板文件路径
 */
export function pjWritingStyleTemplate() { return `${PJ_TEMPLATE_DIR}/文笔风格模板.md`; }

/** v4.0 新模板 */
/**
 * 旧版模板路径（兼容保留）。
 *
 * @legacy 内置模板仍用这些路径定位系统模板文件（见 engine/template-service.ts 的
 * TEMPLATE_PATH_MAP），只是命名沿用旧称，不计划移除。
 *
 * @returns 模板文件路径
 */
export function pjBodyTemplate() { return `${PJ_TEMPLATE_DIR}/正文模板.md`; }
/**
 * 旧版模板路径（兼容保留）。
 *
 * @legacy 内置模板仍用这些路径定位系统模板文件（见 engine/template-service.ts 的
 * TEMPLATE_PATH_MAP），只是命名沿用旧称，不计划移除。
 *
 * @returns 模板文件路径
 */
export function pjInfoPlanTemplate() { return `${PJ_TEMPLATE_DIR}/信息规划模板.md`; }
/**
 * 旧版模板路径（兼容保留）。
 *
 * @legacy 内置模板仍用这些路径定位系统模板文件（见 engine/template-service.ts 的
 * TEMPLATE_PATH_MAP），只是命名沿用旧称，不计划移除。
 *
 * @returns 模板文件路径
 */
export function pjPlotDistillTemplate() { return `${PJ_TEMPLATE_DIR}/情节蒸馏模板.md`; }
/**
 * 旧版模板路径（兼容保留）。
 *
 * @legacy 内置模板仍用这些路径定位系统模板文件（见 engine/template-service.ts 的
 * TEMPLATE_PATH_MAP），只是命名沿用旧称，不计划移除。
 *
 * @returns 模板文件路径
 */
export function pjOutlineTemplate() { return `${PJ_TEMPLATE_DIR}/大纲摘要模板.md`; }
/**
 * 旧版模板路径（兼容保留）。
 *
 * @legacy 内置模板仍用这些路径定位系统模板文件（见 engine/template-service.ts 的
 * TEMPLATE_PATH_MAP），只是命名沿用旧称，不计划移除。
 *
 * @returns 模板文件路径
 */
export function pjAnalysisTemplate() { return `${PJ_TEMPLATE_DIR}/分析报告模板.md`; }
/**
 * 旧版模板路径（兼容保留）。
 *
 * @legacy 内置模板仍用这些路径定位系统模板文件（见 engine/template-service.ts 的
 * TEMPLATE_PATH_MAP），只是命名沿用旧称，不计划移除。
 *
 * @returns 模板文件路径
 */
export function pjSettlementTemplate() { return `${PJ_TEMPLATE_DIR}/结算表模板.md`; }
/**
 * 旧版模板路径（兼容保留）。
 *
 * @legacy 内置模板仍用这些路径定位系统模板文件（见 engine/template-service.ts 的
 * TEMPLATE_PATH_MAP），只是命名沿用旧称，不计划移除。
 *
 * @returns 模板文件路径
 */
export function pjVolumeOutlineTemplate() { return `${PJ_TEMPLATE_DIR}/分卷大纲模板.md`; }
/**
 * 旧版模板路径（兼容保留）。
 *
 * @legacy 内置模板仍用这些路径定位系统模板文件（见 engine/template-service.ts 的
 * TEMPLATE_PATH_MAP），只是命名沿用旧称，不计划移除。
 *
 * @returns 模板文件路径
 */
export function pjWorldviewTemplate() { return `${PJ_TEMPLATE_DIR}/世界观模板.md`; }
/**
 * 旧版模板路径（兼容保留）。
 *
 * @legacy 内置模板仍用这些路径定位系统模板文件（见 engine/template-service.ts 的
 * TEMPLATE_PATH_MAP），只是命名沿用旧称，不计划移除。
 *
 * @returns 模板文件路径
 */
export function pjItemTemplate() { return `${PJ_TEMPLATE_DIR}/物品模板.md`; }

/** V2 步骤模板 */
/**
 * 旧版模板路径（兼容保留）。
 *
 * @legacy 内置模板仍用这些路径定位系统模板文件（见 engine/template-service.ts 的
 * TEMPLATE_PATH_MAP），只是命名沿用旧称，不计划移除。
 *
 * @returns 模板文件路径
 */
export function pjContinuityReviewTemplate() { return `${PJ_TEMPLATE_DIR}/连贯性审查模板.md`; }
/**
 * 旧版模板路径（兼容保留）。
 *
 * @legacy 内置模板仍用这些路径定位系统模板文件（见 engine/template-service.ts 的
 * TEMPLATE_PATH_MAP），只是命名沿用旧称，不计划移除。
 *
 * @returns 模板文件路径
 */
export function pjSelfCheckTemplate() { return `${PJ_TEMPLATE_DIR}/自检报告模板.md`; }
/**
 * 旧版模板路径（兼容保留）。
 *
 * @legacy 内置模板仍用这些路径定位系统模板文件（见 engine/template-service.ts 的
 * TEMPLATE_PATH_MAP），只是命名沿用旧称，不计划移除。
 *
 * @returns 模板文件路径
 */
export function pjFixTemplate() { return `${PJ_TEMPLATE_DIR}/修正记录模板.md`; }
/**
 * 旧版模板路径（兼容保留）。
 *
 * @legacy 内置模板仍用这些路径定位系统模板文件（见 engine/template-service.ts 的
 * TEMPLATE_PATH_MAP），只是命名沿用旧称，不计划移除。
 *
 * @returns 模板文件路径
 */
export function pjFinalFixTemplate() { return `${PJ_TEMPLATE_DIR}/最终修正模板.md`; }
/**
 * 旧版模板路径（兼容保留）。
 *
 * @legacy 内置模板仍用这些路径定位系统模板文件（见 engine/template-service.ts 的
 * TEMPLATE_PATH_MAP），只是命名沿用旧称，不计划移除。
 *
 * @returns 模板文件路径
 */
export function pjQualityControlTemplate() { return `${PJ_TEMPLATE_DIR}/质量控制模板.md`; }
/**
 * 旧版模板路径（兼容保留）。
 *
 * @legacy 内置模板仍用这些路径定位系统模板文件（见 engine/template-service.ts 的
 * TEMPLATE_PATH_MAP），只是命名沿用旧称，不计划移除。
 *
 * @returns 模板文件路径
 */
export function pjEmotionPlanTemplate() { return `${PJ_TEMPLATE_DIR}/情绪规划模板.md`; }
/**
 * 旧版模板路径（兼容保留）。
 *
 * @legacy 内置模板仍用这些路径定位系统模板文件（见 engine/template-service.ts 的
 * TEMPLATE_PATH_MAP），只是命名沿用旧称，不计划移除。
 *
 * @returns 模板文件路径
 */
export function pjSceneExpandTemplate() { return `${PJ_TEMPLATE_DIR}/Scene展开模板.md`; }
/**
 * 旧版模板路径（兼容保留）。
 *
 * @legacy 内置模板仍用这些路径定位系统模板文件（见 engine/template-service.ts 的
 * TEMPLATE_PATH_MAP），只是命名沿用旧称，不计划移除。
 *
 * @returns 模板文件路径
 */
export function pjCharacterSoulTemplate() { return `${PJ_TEMPLATE_DIR}/角色灵魂模板.md`; }

// ============================================================
// 7.5 AI Prompt 模板（v4.1.0 P7 新增）
// ============================================================
/**
 * 路径常量 PJ_PROMPT_TEMPLATE_DIR：``${PJ_TEMPLATE_DIR}/prompts``。
 */
export const PJ_PROMPT_TEMPLATE_DIR = `${PJ_TEMPLATE_DIR}/prompts`;
/**
 * pjPromptSystemTemplate：返回路径 ``${PJ_PROMPT_TEMPLATE_DIR}/${stepKey}-system.md``。
 *
 * @param stepKey - 步骤键
 * @returns 拼接后的 vault 相对路径
 */
export function pjPromptSystemTemplate(stepKey: string) { return `${PJ_PROMPT_TEMPLATE_DIR}/${stepKey}-system.md`; }
/**
 * pjPromptUserTemplate：返回路径 ``${PJ_PROMPT_TEMPLATE_DIR}/${stepKey}-user.md``。
 *
 * @param stepKey - 步骤键
 * @returns 拼接后的 vault 相对路径
 */
export function pjPromptUserTemplate(stepKey: string) { return `${PJ_PROMPT_TEMPLATE_DIR}/${stepKey}-user.md`; }
/**
 * pjWritingRulesPromptTemplate：返回路径 ``${PJ_PROMPT_TEMPLATE_DIR}/writing-rules.md``。
 *
 * @returns 拼接后的 vault 相对路径
 */
export function pjWritingRulesPromptTemplate() { return `${PJ_PROMPT_TEMPLATE_DIR}/writing-rules.md`; }

// ============================================================
// 8. 同人设定库
// ============================================================
/**
 * v4.0: 99- → 05-
 *
 * @param project - 项目（路径或对象）
 */
export function pjFanficDir(project: string) { return `${project}/05-同人设定库`; }
/**
 * pjFanficFile：返回路径 ``${project}/05-同人设定库/${sanitizeName(name)}.md``。
 *
 * @param project - 项目路径
 * @param name - 实体名
 * @returns 拼接后的 vault 相对路径
 */
export function pjFanficFile(project: string, name: string) { return `${project}/05-同人设定库/${sanitizeName(name)}.md`; }
/**
 * 同人设定草稿（未通过人工审核，不得绑定到项目）
 *
 * @param project - 项目（路径或对象）
 */
export function pjFanficPendingDir(project: string) { return `${project}/05-同人设定库/_待审核`; }
/**
 * 同人考据资料缓存（来源、摘录、哈希）
 *
 * @param project - 项目（路径或对象）
 * @param workName - 作品名
 */
export function pjFanficResearchDir(project: string, workName: string) { return `${project}/05-同人设定库/_资料/${sanitizeName(workName)}`; }
/**
 * 人工审核记录 sidecar
 *
 * @param project - 项目（路径或对象）
 */
export function pjFanficAuditDir(project: string) { return `${project}/05-同人设定库/_审核`; }
/**
 * 审核通过的正式同人设定路径
 *
 * @param project - 项目（路径或对象）
 * @param workName - 作品名
 */
export function pjFanficApprovedFile(project: string, workName: string) { return `${pjFanficDir(project)}/${sanitizeName(workName)}设定.md`; }

// ============================================================
// 9. 项目总控
// ============================================================
/**
 * pjControlDir：返回路径 ``${project}/04-项目总控``。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault 相对路径
 */
export function pjControlDir(project: string) { return `${project}/04-项目总控`; }

// ============================================================
// 10. 写作规则（模板路径）
// ============================================================
/**
 * 路径常量 WRITING_RULES_PATH_PROJECT：`'00-系统模板/写作规则.md'`。
 */
export const WRITING_RULES_PATH_PROJECT = '00-系统模板/写作规则.md';
/**
 * 路径常量 WRITING_RULES_PATH_TEMPLATE：``${PJ_TEMPLATE_DIR}/写作规则.md``。
 */
export const WRITING_RULES_PATH_TEMPLATE = `${PJ_TEMPLATE_DIR}/写作规则.md`;
/**
 * pjWritingRulesTemplate：返回路径 `WRITING_RULES_PATH_TEMPLATE`。
 *
 * @returns 拼接后的 vault 相对路径
 */
export function pjWritingRulesTemplate() { return WRITING_RULES_PATH_TEMPLATE; }

// ============================================================
// 11. 别名函数（更具可读性的 API）
// ============================================================
/**
 * getWorldviewPath：返回路径 `pjWorldview(project)`。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault/插件相对路径
 */
export function getWorldviewPath(project: string): string { return pjWorldview(project); }
/**
 * getSettingLibPath：返回路径 `pjSettingLib(project)`。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault/插件相对路径
 */
export function getSettingLibPath(project: string): string { return pjSettingLib(project); }
/**
 * getWritingStylePath：返回路径 `pjWritingStyle(project)`。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault/插件相对路径
 */
export function getWritingStylePath(project: string): string { return pjWritingStyle(project); }
/**
 * getLegacyWritingStylePath：返回路径 ``${project}/文笔风格.md``。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault/插件相对路径
 */
export function getLegacyWritingStylePath(project: string): string { return `${project}/文笔风格.md`; }
/**
 * getVolumeOutlinePath：返回路径 `pjVolumeOutlineFile(project, 1)`。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault/插件相对路径
 */
export function getVolumeOutlinePath(project: string): string { return pjVolumeOutlineFile(project, 1); }

// ============================================================
// 12. 项目总控文件
// ============================================================
/**
 * 信息债看板
 *
 * @param project - 项目（路径或对象）
 */
export function pjInfoDebtBoard(project: string) { return `${project}/04-项目总控/信息债看板.md`; }
/**
 * 全书简介多版本目录（v4.18）
 *
 * @param project - 项目（路径或对象）
 */
export function pjSynopsisDir(project: string) { return `${pjControlDir(project)}/全书简介`; }
/**
 * pjSynopsisIndexFile：返回路径 ``${pjSynopsisDir(project)}/index.json``。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault 相对路径
 */
export function pjSynopsisIndexFile(project: string) { return `${pjSynopsisDir(project)}/index.json`; }
/**
 * pjSynopsisDraftFile：返回路径 ``${pjSynopsisDir(project)}/草稿.md``。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault 相对路径
 */
export function pjSynopsisDraftFile(project: string) { return `${pjSynopsisDir(project)}/草稿.md`; }
/**
 * pjSynopsisVersionFile：返回路径 ``${pjSynopsisDir(project)}/${sanitizeName(id)}.md``。
 *
 * @param project - 项目路径
 * @param id - 标识
 * @returns 拼接后的 vault 相对路径
 */
export function pjSynopsisVersionFile(project: string, id: string) { return `${pjSynopsisDir(project)}/${sanitizeName(id)}.md`; }
/**
 * 兼容文件：当前采用版本
 *
 * @param project - 项目（路径或对象）
 */
export function pjSynopsisAdoptedFile(project: string) { return `${pjControlDir(project)}/全书简介.md`; }
/**
 * 叙事总览
 *
 * @param project - 项目（路径或对象）
 */
export function pjNarrativeOverview(project: string) { return `${project}/04-项目总控/叙事总览.md`; }
/**
 * 每章世界状态快照目录
 *
 * @param project - 项目（路径或对象）
 */
export function pjChapterStateSnapshotDir(project: string) { return `${project}/04-项目总控/章节状态快照`; }
/**
 * 第 N 章结束状态快照
 *
 * @param project - 项目（路径或对象）
 * @param chapterNum - 章号
 */
export function pjChapterStateSnapshot(project: string, chapterNum: number) {
    return `${pjChapterStateSnapshotDir(project)}/第${chapterNum}章_状态快照.md`;
}
/**
 * 事实索引（故事质量闭环 Task 11 待确认队列落盘）
 *
 * @param project - 项目（路径或对象）
 */
export function pjFactIndexFile(project: string) { return `${project}/04-项目总控/事实索引.json`; }
/**
 * 生成断点目录（故事质量闭环 Task 7/10 断点落盘）
 *
 * @param project - 项目（路径或对象）
 */
export function pjCheckpointDir(project: string) { return `${project}/04-项目总控/断点`; }

// ============================================================
// 12.1 全局分析报告（与作品无关的平台级数据）
// ============================================================
/** 平台榜单分析目录：不属于任何作品，统一落在元文件全局层，禁止写 vault 根目录 */
export const GLOBAL_RANK_DIR = '元文件/06-榜单分析';
/**
 * globalRankFile：返回路径 ``${GLOBAL_RANK_DIR}/${sanitizeName(name)}.md``。
 *
 * @param name - 实体名
 * @returns 拼接后的 vault 相对路径
 */
export function globalRankFile(name: string) { return `${GLOBAL_RANK_DIR}/${sanitizeName(name)}.md`; }

// ============================================================
// 13. 实体目录常量（供 filter / startsWith 判断使用）
// ============================================================
/**
 * 路径常量 SUBDIR_BODY_ROOT：`'03-大纲与章节/正文'`。
 */
export const SUBDIR_BODY_ROOT = '03-大纲与章节/正文';
/**
 * 路径常量 SUBDIR_STEP_ROOT：`'03-大纲与章节/步骤结果'`。
 */
export const SUBDIR_STEP_ROOT = '03-大纲与章节/步骤结果';
/**
 * 路径常量 SUBDIR_VOLUME_OUTLINE：`'03-大纲与章节/分卷大纲'`。
 */
export const SUBDIR_VOLUME_OUTLINE = '03-大纲与章节/分卷大纲';
/**
 * 路径常量 SUBDIR_OUTLINE_ROOT：`'03-大纲与章节'`。
 */
export const SUBDIR_OUTLINE_ROOT = '03-大纲与章节';
/**
 * 路径常量 SUBDIR_TIMELINE：`'02-时间线与伏笔'`。
 */
export const SUBDIR_TIMELINE = '02-时间线与伏笔';
/**
 * 路径常量 SUBDIR_CONTROL：`'04-项目总控'`。
 */
export const SUBDIR_CONTROL = '04-项目总控';
/**
 * 路径常量 SUBDIR_FANFIC：`'05-同人设定库'`。
 */
export const SUBDIR_FANFIC = '05-同人设定库';

/**
 * isInCharsDir 函数。
 * @param project - 项目（路径或对象）
 * @param filePath - 文件路径
 * @returns 是否成功
 */
export function isInCharsDir(project: string, filePath: string): boolean {
    return filePath.startsWith(`${project}/${SUBDIR_CHARS}/`);
}
/**
 * isInLocsDir 函数。
 * @param project - 项目（路径或对象）
 * @param filePath - 文件路径
 * @returns 是否成功
 */
export function isInLocsDir(project: string, filePath: string): boolean {
    return filePath.startsWith(`${project}/${SUBDIR_LOCS}/`);
}
/**
 * isInFactionsDir 函数。
 * @param project - 项目（路径或对象）
 * @param filePath - 文件路径
 * @returns 是否成功
 */
export function isInFactionsDir(project: string, filePath: string): boolean {
    return filePath.startsWith(`${project}/${SUBDIR_FACTIONS}/`);
}
/**
 * isInItemsDir 函数。
 * @param project - 项目（路径或对象）
 * @param filePath - 文件路径
 * @returns 是否成功
 */
export function isInItemsDir(project: string, filePath: string): boolean {
    return filePath.startsWith(`${project}/${SUBDIR_ITEMS}/`);
}
/**
 * isInOutlineDir 函数。
 * @param project - 项目（路径或对象）
 * @param filePath - 文件路径
 * @returns 是否成功
 */
export function isInOutlineDir(project: string, filePath: string): boolean {
    return filePath.startsWith(`${project}/03-大纲与章节/`);
}
/**
 * isInBodyDir 函数。
 * @param project - 项目（路径或对象）
 * @param filePath - 文件路径
 * @returns 是否成功
 */
export function isInBodyDir(project: string, filePath: string): boolean {
    return filePath.startsWith(`${project}/${SUBDIR_BODY_ROOT}/`);
}
/**
 * isInStepDir 函数。
 * @param project - 项目（路径或对象）
 * @param filePath - 文件路径
 * @returns 是否成功
 */
export function isInStepDir(project: string, filePath: string): boolean {
    return filePath.startsWith(`${project}/${SUBDIR_STEP_ROOT}/`);
}

/**
 * 从项目内文件路径取出卷目录名（正文/步骤结果两层根下）。
 *
 * 项目名允许出现正则元字符（Agent 改名、AI 自动改名、历史/同步进来的文件夹名都可能含
 * `(`、`[`、`+` 等），把 `project` 原样拼进 `new RegExp` 会抛 SyntaxError 或永不匹配，
 * 导致调用方卷列表静默为空。这里先按 `${project}/` 划定项目边界，再对剩余路径用固定正则解析。
 *
 * @param filePath - vault 相对文件路径
 * @param project - 项目路径（如「长篇小说/书A」）
 * @returns 卷目录名（如「第3卷」）；不在该项目正文/步骤结果卷目录下时返回 null
 */
export function volumeDirFromProjectPath(filePath: string, project: string): string | null {
    const root = String(project || '').replace(/\/+$/, '');
    const path = String(filePath || '').replace(/\\/g, '/');
    if (!root || !path.startsWith(`${root}/`)) return null;
    const rest = path.slice(root.length + 1);
    for (const rootDir of [SUBDIR_BODY_ROOT, SUBDIR_STEP_ROOT]) {
        if (!rest.startsWith(`${rootDir}/`)) continue;
        const volume = rest.slice(rootDir.length + 1).split('/')[0] || '';
        return /^第[0-9]+卷$/.test(volume) ? volume : null;
    }
    return null;
}

/**
 * 从一批文件路径收集项目下的卷目录（去重，保持首次出现顺序）。
 *
 * @param filePaths - vault 相对文件路径集合
 * @param project - 项目路径
 * @returns 卷目录名数组
 */
export function collectVolumeDirs(filePaths: Iterable<string>, project: string): string[] {
    const seen = new Set<string>();
    const volumes: string[] = [];
    for (const filePath of filePaths) {
        const volume = volumeDirFromProjectPath(filePath, project);
        if (volume && !seen.has(volume)) {
            seen.add(volume);
            volumes.push(volume);
        }
    }
    return volumes;
}

// ============================================================
// 14. 插件数据目录（配置目录/plugins/ 下）
// ============================================================
/**
 * 插件根目录的兜底值。Obsidian 允许用户改 `vault.configDir`（如 `.config/obsidian`），
 * 插件文件夹名也可能是 BRAT 安装的 `obsidian-novel-writer-ai`——因此**不能在业务代码里
 * 直接拼 `.obsidian/plugins/novel-writer-ai`**。插件 onload 时用
 * `${vault.configDir}/${manifest.dir}` 调 setPluginRootDir() 覆盖；测试/纯函数环境走兜底。
 */
const DEFAULT_PLUGIN_ROOT_DIR = '.obsidian/plugins/novel-writer-ai';
let pluginRootDir = DEFAULT_PLUGIN_ROOT_DIR;

/**
 * 判断原始输入是不是绝对路径/盘符/带协议（S3-16）。
 *
 * 必须在「去前导斜杠」之前判定：`/etc` 清洗后会变成相对路径 `etc`，
 * 先清洗再判定就会把绝对路径静默当成 vault 内相对目录。
 *
 * @param raw - 用户/清单提供的原始目录串
 * @returns 是否为绝对形态（应直接拒绝）
 */
function isAbsoluteDirInput(raw: string): boolean {
    const text = String(raw || '').trim().replace(/\\/g, '/');
    if (!text) return false;
    if (text.startsWith('/')) return true; // 含 `//server/share` UNC
    if (/^[a-zA-Z]:/.test(text)) return true;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(text)) return true;
    return false;
}

/**
 * 判断是否可安全拼接的 vault 相对目录（S3-16）。
 *
 * 拒绝：盘符（`C:`）、绝对路径（`/`、`\\`、`//`）、带协议（`file://`）、
 * 控制字符、空段与 `.` / `..` 段。`manifest.dir` 来自插件清单，可能被同步数据或
 * 篡改的安装包污染，单点越界会写穿到 vault 之外。
 *
 * @param dir - 待判定的目录（已做斜杠归一与首尾去斜杠）
 * @returns 是否可安全使用
 */
function isSafeVaultRelativeDir(dir: string): boolean {
    if (!dir) return false;
    if (/^[a-zA-Z]:/.test(dir)) return false;
    if (dir.startsWith('/')) return false;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(dir)) return false;
    // eslint-disable-next-line no-control-regex -- 目录校验必须拒绝控制字符
    if (/[\u0000-\u001f\u007f]/.test(dir)) return false;
    for (const segment of dir.split('/')) {
        if (!segment || segment === '.' || segment === '..') return false;
    }
    return true;
}

/**
 * setPluginRootDir：注入插件实际根目录（`configDir` + `manifest.dir`），onload 时调用一次。
 *
 * S3-16：非法目录（盘符/绝对路径/`..` 段）直接忽略，保留上一次的合法值，
 * 避免被污染的 `manifest.dir` 把插件写盘根目录带到 vault 之外。
 *
 * @param dir - vault 相对的插件根目录，如 `.obsidian/plugins/novel-writer-ai`
 */
export function setPluginRootDir(dir: string): void {
    if (isAbsoluteDirInput(dir)) return;
    const cleaned = dir.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (isSafeVaultRelativeDir(cleaned)) pluginRootDir = cleaned;
}

/**
 * 由 configDir 与 manifest.dir 计算插件根目录。
 *
 * SEC/审计（2026-11-10）：`manifest.dir` 是**vault 相对路径**，通常已含 `.obsidian/`；
 * 旧实现无条件 `${configDir}/${manifest.dir}`，在真实 vault 里得到
 * `.obsidian/.obsidian/plugins/...`，导致 usage-ledger/writing-stats 等写入错误目录。
 * 这里对「已含 configDir」的情况幂等返回，兼容只给 `plugins/x` 的旧形态。
 *
 * @param configDir - `vault.configDir`（如 `.obsidian`）
 * @param manifestDir - `manifest.dir`（vault 相对，可能已含 configDir）
 * @returns 规范化后的插件根目录
 *
 * @example
 * resolvePluginRootDir('.obsidian', '.obsidian/plugins/novel-writer-ai')
 * // => '.obsidian/plugins/novel-writer-ai'
 * resolvePluginRootDir('.obsidian', 'plugins/novel-writer-ai')
 * // => '.obsidian/plugins/novel-writer-ai'
 */
export function resolvePluginRootDir(configDir: string, manifestDir: string): string {
    // S3-16：绝对形态必须在清洗前拒绝，否则 `/etc` 会被剥成相对路径 `etc`
    if (isAbsoluteDirInput(configDir) || isAbsoluteDirInput(manifestDir)) return pluginRootDir;
    const config = String(configDir || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const dir = String(manifestDir || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!dir) return pluginRootDir;
    // S3-16：被污染的 manifest.dir（`..`/绝对路径/盘符）不得成为写盘根目录
    if (!isSafeVaultRelativeDir(config)) return pluginRootDir;
    if (!isSafeVaultRelativeDir(dir)) return pluginRootDir;
    if (dir === config || dir.startsWith(`${config}/`)) return dir;
    const joined = `${config}/${dir}`;
    return isSafeVaultRelativeDir(joined) ? joined : pluginRootDir;
}

/**
 * pluginRootDirPath：返回插件实际根目录（已注入则为真实路径，否则兜底）。
 *
 * @returns vault/插件相对路径
 */
export function pluginRootDirPath(): string { return pluginRootDir; }

/**
 * pluginSettingsBackupFile：`data.json.bak` 的唯一路径（插件根目录，不是 data/ 子目录）。
 *
 * SEC-11 后续审计：写入方在插件根目录，读取方此前拼成 `data/data.json.bak`，
 * 导致备份中心永远看不到明文副本、告警文案成为死代码。
 *
 * @returns 插件根目录下的 data.json.bak 路径
 */
export function pluginSettingsBackupFile(): string { return `${pluginRootDir}/data.json.bak`; }

/**
 * pluginSettingsFile：Obsidian 设置文件 `data.json` 的插件根目录路径。
 *
 * 供备份/迁移读取源文件；业务代码不得再直接拼 `manifest.dir`。
 *
 * @returns 插件根目录下的 data.json 路径
 */
export function pluginSettingsFile(): string { return `${pluginRootDir}/data.json`; }

/**
 * pluginSessionsDir：插件目录下的 `.sessions`（分析会话存档）。
 *
 * @returns 插件根目录下的 .sessions 路径
 */
export function pluginSessionsDir(): string { return `${pluginRootDir}/.sessions`; }

/**
 * pluginDataDir：返回插件数据目录 `${pluginRootDir}/data`。
 *
 * @returns 拼接后的 vault/插件相对路径
 */
export function pluginDataDir(): string { return `${pluginRootDir}/data`; }

/**
 * pluginDataFile：返回插件数据目录下的文件名路径。
 *
 * @param name - 数据目录内的文件名（可含子目录）
 * @returns 拼接后的 vault/插件相对路径
 */
export function pluginDataFile(name: string): string { return `${pluginDataDir()}/${name}`; }

/**
 * pluginPreferenceFile：返回路径 ``${pluginDataDir()}/${project}-preferences.json``。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault/插件相对路径
 */
export function pluginPreferenceFile(project: string): string { return `${pluginDataDir()}/${project}-preferences.json`; }
/**
 * pluginStylePatternsFile：返回路径 ``${pluginDataDir()}/${project}-style-patterns.json``。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault/插件相对路径
 */
export function pluginStylePatternsFile(project: string): string { return `${pluginDataDir()}/${project}-style-patterns.json`; }

/**
 * 语料单元库路径（AR77 缺陷 144）。
 *
 * 存插件数据目录而非用户 vault：这是派生知识，不是用户的创作内容；
 * 与 usage-ledger / style-patterns 同口径。
 *
 * @returns vault 相对路径
 * @example
 * pluginCorpusUnitsFile(); // data 目录下的 corpus-units.json
 */
export function pluginCorpusUnitsFile(): string { return `${pluginDataDir()}/corpus-units.json`; }

// ============================================================
// 15. 写作指纹库
// ============================================================
/**
 * 路径常量 FINGERPRINT_LIBRARY_DIR：`'fingerprint-library'`。
 */
export const FINGERPRINT_LIBRARY_DIR = 'fingerprint-library';
/**
 * 路径常量 GLOBAL_FINGERPRINTS_FILE：`'global-fingerprints.json'`。
 */
export const GLOBAL_FINGERPRINTS_FILE = 'global-fingerprints.json';
/**
 * 路径常量 FINGERPRINT_VECTORS_DIR：`'vectors'`。
 */
export const FINGERPRINT_VECTORS_DIR = 'vectors';
/**
 * 路径常量 PROJECT_FINGERPRINT_LIBRARY_DIR：`'写作指纹库'`。
 */
export const PROJECT_FINGERPRINT_LIBRARY_DIR = '写作指纹库';
/**
 * 路径常量 PROJECT_FINGERPRINTS_FILE：`'project-fingerprints.json'`。
 */
export const PROJECT_FINGERPRINTS_FILE = 'project-fingerprints.json';
/**
 * 路径常量 TEMPLATE_FINGERPRINTS_FILE：`'template-fingerprints.json'`。
 */
export const TEMPLATE_FINGERPRINTS_FILE = 'template-fingerprints.json';
/**
 * 路径常量 PROJECT_GLOBAL_FINGERPRINT_STATE_FILE：`'global-fingerprint-state.json'`。
 */
export const PROJECT_GLOBAL_FINGERPRINT_STATE_FILE = 'global-fingerprint-state.json';
/**
 * 路径常量 FINGERPRINT_INTENSITY_CONFIG_FILE：`'fingerprint-intensity-config.json'`。
 */
export const FINGERPRINT_INTENSITY_CONFIG_FILE = 'fingerprint-intensity-config.json';

/**
 * globalFingerprintLibraryDir：返回路径 ``${pluginDataDir()}/${FINGERPRINT_LIBRARY_DIR}``。
 *
 * @returns 拼接后的 vault/插件相对路径
 */
export function globalFingerprintLibraryDir(): string { return `${pluginDataDir()}/${FINGERPRINT_LIBRARY_DIR}`; }
/**
 * globalFingerprintsFile：返回路径 ``${pluginDataDir()}/${GLOBAL_FINGERPRINTS_FILE}``。
 *
 * @returns 拼接后的 vault/插件相对路径
 */
export function globalFingerprintsFile(): string { return `${pluginDataDir()}/${GLOBAL_FINGERPRINTS_FILE}`; }
/**
 * globalFingerprintVectorsDir：返回路径 ``${pluginDataDir()}/${FINGERPRINT_LIBRARY_DIR}/${FINGERPRINT_VECTORS_DIR}``。
 *
 * @returns 拼接后的 vault/插件相对路径
 */
export function globalFingerprintVectorsDir(): string { return `${pluginDataDir()}/${FINGERPRINT_LIBRARY_DIR}/${FINGERPRINT_VECTORS_DIR}`; }
/**
 * projectFingerprintLibraryDir：返回路径 ``${pjControlDir(project)}/${PROJECT_FINGERPRINT_LIBRARY_DIR}``。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault/插件相对路径
 */
export function projectFingerprintLibraryDir(project: string): string { return `${pjControlDir(project)}/${PROJECT_FINGERPRINT_LIBRARY_DIR}`; }
/**
 * projectFingerprintsFile：返回路径 ``${pjControlDir(project)}/${PROJECT_FINGERPRINT_LIBRARY_DIR}/${PROJECT_FINGERPRINTS_FILE}``。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault/插件相对路径
 */
export function projectFingerprintsFile(project: string): string { return `${pjControlDir(project)}/${PROJECT_FINGERPRINT_LIBRARY_DIR}/${PROJECT_FINGERPRINTS_FILE}`; }
/**
 * projectFingerprintVectorsDir：返回路径 ``${pjControlDir(project)}/${PROJECT_FINGERPRINT_LIBRARY_DIR}/${FINGERPRINT_VECTORS_DIR}``。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault/插件相对路径
 */
export function projectFingerprintVectorsDir(project: string): string { return `${pjControlDir(project)}/${PROJECT_FINGERPRINT_LIBRARY_DIR}/${FINGERPRINT_VECTORS_DIR}`; }
/**
 * templateFingerprintLibraryDir：返回路径 ``${PJ_CONTROL_DIR}/${PROJECT_FINGERPRINT_LIBRARY_DIR}``。
 *
 * @returns 拼接后的 vault/插件相对路径
 */
export function templateFingerprintLibraryDir(): string { return `${PJ_CONTROL_DIR}/${PROJECT_FINGERPRINT_LIBRARY_DIR}`; }
/**
 * templateFingerprintsFile：返回路径 ``${PJ_CONTROL_DIR}/${PROJECT_FINGERPRINT_LIBRARY_DIR}/${TEMPLATE_FINGERPRINTS_FILE}``。
 *
 * @returns 拼接后的 vault/插件相对路径
 */
export function templateFingerprintsFile(): string { return `${PJ_CONTROL_DIR}/${PROJECT_FINGERPRINT_LIBRARY_DIR}/${TEMPLATE_FINGERPRINTS_FILE}`; }
/**
 * templateFingerprintVectorsDir：返回路径 ``${PJ_CONTROL_DIR}/${PROJECT_FINGERPRINT_LIBRARY_DIR}/${FINGERPRINT_VECTORS_DIR}``。
 *
 * @returns 拼接后的 vault/插件相对路径
 */
export function templateFingerprintVectorsDir(): string { return `${PJ_CONTROL_DIR}/${PROJECT_FINGERPRINT_LIBRARY_DIR}/${FINGERPRINT_VECTORS_DIR}`; }
/**
 * projectGlobalFingerprintStateFile：返回路径 ``${pjControlDir(project)}/${PROJECT_FINGERPRINT_LIBRARY_DIR}/${PROJECT_GLOBAL_FINGERPRINT_STATE_FILE}``。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault/插件相对路径
 */
export function projectGlobalFingerprintStateFile(project: string): string { return `${pjControlDir(project)}/${PROJECT_FINGERPRINT_LIBRARY_DIR}/${PROJECT_GLOBAL_FINGERPRINT_STATE_FILE}`; }
/**
 * projectFingerprintIntensityFile：返回路径 ``${pjControlDir(project)}/${PROJECT_FINGERPRINT_LIBRARY_DIR}/${FINGERPRINT_INTENSITY_CONFIG_FILE}``。
 *
 * @param project - 项目路径
 * @returns 拼接后的 vault/插件相对路径
 */
export function projectFingerprintIntensityFile(project: string): string { return `${pjControlDir(project)}/${PROJECT_FINGERPRINT_LIBRARY_DIR}/${FINGERPRINT_INTENSITY_CONFIG_FILE}`; }

/**
 * 路径常量 GLOBAL_FINGERPRINT_INTENSITY_FILE：`'global-fingerprint-intensity.json'`。
 *
 * 全局指纹的**默认强度**（v4.83.1）。与项目级覆盖文件构成两层：
 * 读取时项目覆盖优先，否则回落到这里，都没有才用引擎默认。
 */
export const GLOBAL_FINGERPRINT_INTENSITY_FILE = 'global-fingerprint-intensity.json';

/**
 * globalFingerprintIntensityFile：返回路径 ``${pluginDataDir()}/${GLOBAL_FINGERPRINT_INTENSITY_FILE}``。
 *
 * 全局指纹强度的默认层；项目级覆盖在
 * `projectFingerprintIntensityFile(project)`。
 *
 * @returns 拼接后的 vault/插件相对路径
 */
export function globalFingerprintIntensityFile(): string { return `${pluginDataDir()}/${GLOBAL_FINGERPRINT_INTENSITY_FILE}`; }

// ============================================================
// 16. 写作知识库
// ============================================================
/**
 * 路径常量 DEFAULT_KNOWLEDGE_BASE_DIR：`'写作知识库'`。
 */
export const DEFAULT_KNOWLEDGE_BASE_DIR = '写作知识库';
/**
 * 路径常量 KB_INDEX_FILE：`'知识库索引.md'`。
 */
export const KB_INDEX_FILE = '知识库索引.md';
/**
 * 路径常量 KB_TAG_SYSTEM_FILE：`'标签体系.md'`。
 */
export const KB_TAG_SYSTEM_FILE = '标签体系.md';
/**
 * 路径常量 KB_BASIC_INFO_FILE：`'基本信息.md'`。
 */
export const KB_BASIC_INFO_FILE = '基本信息.md';
/**
 * 路径常量 KB_STYLE_FINGERPRINT_FILE：`'风格指纹.json'`。
 */
export const KB_STYLE_FINGERPRINT_FILE = '风格指纹.json';
/**
 * 路径常量 KB_RHYTHM_ANALYSIS_FILE：`'节奏分析.md'`。
 */
export const KB_RHYTHM_ANALYSIS_FILE = '节奏分析.md';
/**
 * 路径常量 KB_WRITING_TECHNIQUES_FILE：`'写作技巧.md'`。
 */
export const KB_WRITING_TECHNIQUES_FILE = '写作技巧.md';
/**
 * 路径常量 KB_STRUCTURE_BREAKDOWN_FILE：`'结构拆解.md'`。
 */
export const KB_STRUCTURE_BREAKDOWN_FILE = '结构拆解.md';
/**
 * 路径常量 KB_CHARACTER_EXTRACTION_FILE：`'人设提取.md'`。
 */
export const KB_CHARACTER_EXTRACTION_FILE = '人设提取.md';
/**
 * 路径常量 KB_FORESHADOW_DB_FILE：`'伏笔库.md'`。
 */
export const KB_FORESHADOW_DB_FILE = '伏笔库.md';
/**
 * 路径常量 KB_COMMERCIAL_ANALYSIS_FILE：`'商业价值.md'`。
 */
export const KB_COMMERCIAL_ANALYSIS_FILE = '商业价值.md';
/**
 * 路径常量 KB_READABILITY_ANALYSIS_FILE：`'可读性分析.md'`。
 */
export const KB_READABILITY_ANALYSIS_FILE = '可读性分析.md';

/**
 * 路径常量 KB_ZHUQUE_DETECTION_FILE：`'朱雀人味检测.md'`。
 *
 * 朱雀 AIGC 检测结果（2026-11-25）。与 8 个统计维度分开存：
 * 它是外部模型判定，不是本地统计，混进「可读性」等文件会误导。
 */
export const KB_ZHUQUE_DETECTION_FILE = '朱雀人味检测.md';

/**
 * kbBookZhuqueDetectionFile：返回路径 ``${kbBookDir(bookName, baseDir)}/${KB_ZHUQUE_DETECTION_FILE}``。
 *
 * @param bookName - 书名
 * @param baseDir - 知识库根目录（可省略）
 * @returns 朱雀检测结果文件路径
 * @example
 * kbBookZhuqueDetectionFile('斗破苍穹') // '知识库/斗破苍穹/朱雀人味检测.md'
 */
export function kbBookZhuqueDetectionFile(bookName: string, baseDir?: string): string {
    return `${kbBookDir(bookName, baseDir)}/${KB_ZHUQUE_DETECTION_FILE}`;
}
/**
 * 路径常量 KB_BREAKDOWN_LOG_FILE：`'拆解日志.md'`。
 */
export const KB_BREAKDOWN_LOG_FILE = '拆解日志.md';
/**
 * 路径常量 KB_VECTORS_DIR：`'knowledge-vectors'`。
 */
export const KB_VECTORS_DIR = 'knowledge-vectors';
/**
 * 路径常量 KB_CONFIG_DIR：`'_config'`。
 */
export const KB_CONFIG_DIR = '_config';
/**
 * 路径常量 KB_CONFIG_FILE：`'knowledge-base-config.json'`。
 */
export const KB_CONFIG_FILE = 'knowledge-base-config.json';
/**
 * 路径常量 KB_IMPORT_HISTORY_FILE：`'import-history.json'`。
 */
export const KB_IMPORT_HISTORY_FILE = 'import-history.json';
/**
 * 路径常量 KB_IMPORT_PRESETS_FILE：`'import-presets.json'`。
 */
export const KB_IMPORT_PRESETS_FILE = 'import-presets.json';
/**
 * 路径常量 KB_GENRE_CORPUS_OVERRIDES_FILE：`'genre-corpus-overrides.json'`（AR77 缺陷 357：题材语料学习层/用户层覆盖）。
 */
export const KB_GENRE_CORPUS_OVERRIDES_FILE = 'genre-corpus-overrides.json';

/**
 * kbKnowledgeBaseDir：返回路径 `baseDir || DEFAULT_KNOWLEDGE_BASE_DIR`。
 *
 * @param baseDir - 参数
 * @returns 拼接后的 vault/插件相对路径
 */
export function kbKnowledgeBaseDir(baseDir?: string): string { return baseDir || DEFAULT_KNOWLEDGE_BASE_DIR; }
/**
 * kbConfigDir：返回路径 ``${kbKnowledgeBaseDir(baseDir)}/${KB_CONFIG_DIR}``。
 *
 * @param baseDir - 参数
 * @returns 拼接后的 vault/插件相对路径
 */
export function kbConfigDir(baseDir?: string): string { return `${kbKnowledgeBaseDir(baseDir)}/${KB_CONFIG_DIR}`; }
/**
 * kbConfigFile：返回路径 ``${kbConfigDir(baseDir)}/${KB_CONFIG_FILE}``。
 *
 * @param baseDir - 参数
 * @returns 拼接后的 vault/插件相对路径
 */
export function kbConfigFile(baseDir?: string): string { return `${kbConfigDir(baseDir)}/${KB_CONFIG_FILE}`; }
/**
 * kbIndexFile：返回路径 ``${kbKnowledgeBaseDir(baseDir)}/${KB_INDEX_FILE}``。
 *
 * @param baseDir - 参数
 * @returns 拼接后的 vault/插件相对路径
 */
export function kbIndexFile(baseDir?: string): string { return `${kbKnowledgeBaseDir(baseDir)}/${KB_INDEX_FILE}`; }
/**
 * kbTagSystemFile：返回路径 ``${kbKnowledgeBaseDir(baseDir)}/${KB_TAG_SYSTEM_FILE}``。
 *
 * @param baseDir - 参数
 * @returns 拼接后的 vault/插件相对路径
 */
export function kbTagSystemFile(baseDir?: string): string { return `${kbKnowledgeBaseDir(baseDir)}/${KB_TAG_SYSTEM_FILE}`; }
/**
 * kbBookDir 函数。
 * @param bookName - 书名
 * @param baseDir - 基础目录
 * @returns 文本结果
 */
export function kbBookDir(bookName: string, baseDir?: string): string {
    // F5：sanitizeName 在原字符替换基础上补 `..` 段剥离，防止书名逃逸出知识库目录
    const safeBookName = sanitizeName(bookName);
    return `${kbKnowledgeBaseDir(baseDir)}/${safeBookName}`;
}
/**
 * kbBookSourceFile：知识库源文本文件路径。
 *
 * v4.79.0（安全审计 ③）：文件名段此前直接用**原始书名**拼接（书名来自导入文件首行/用户手填），
 * `../../x` 可穿越出书目录并向 vault 内任意 .txt 写入。目录与文件名两段都必须走 sanitizeName。
 *
 * @param bookName - 书名
 * @param baseDir - 知识库根目录（可选）
 * @returns 源文本文件路径
 */
export function kbBookSourceFile(bookName: string, baseDir?: string): string {
    return `${kbBookDir(bookName, baseDir)}/${sanitizeName(bookName)}.txt`;
}
/**
 * kbBookBasicInfoFile：返回路径 ``${kbBookDir(bookName, baseDir)}/${KB_BASIC_INFO_FILE}``。
 *
 * @param bookName - 书名
 * @param baseDir - 参数
 * @returns 拼接后的 vault/插件相对路径
 */
export function kbBookBasicInfoFile(bookName: string, baseDir?: string): string { return `${kbBookDir(bookName, baseDir)}/${KB_BASIC_INFO_FILE}`; }
/**
 * kbBookStyleFingerprintFile：返回路径 ``${kbBookDir(bookName, baseDir)}/${KB_STYLE_FINGERPRINT_FILE}``。
 *
 * @param bookName - 书名
 * @param baseDir - 参数
 * @returns 拼接后的 vault/插件相对路径
 */
export function kbBookStyleFingerprintFile(bookName: string, baseDir?: string): string { return `${kbBookDir(bookName, baseDir)}/${KB_STYLE_FINGERPRINT_FILE}`; }
/**
 * kbBookRhythmAnalysisFile：返回路径 ``${kbBookDir(bookName, baseDir)}/${KB_RHYTHM_ANALYSIS_FILE}``。
 *
 * @param bookName - 书名
 * @param baseDir - 参数
 * @returns 拼接后的 vault/插件相对路径
 */
export function kbBookRhythmAnalysisFile(bookName: string, baseDir?: string): string { return `${kbBookDir(bookName, baseDir)}/${KB_RHYTHM_ANALYSIS_FILE}`; }
/**
 * kbBookWritingTechniquesFile：返回路径 ``${kbBookDir(bookName, baseDir)}/${KB_WRITING_TECHNIQUES_FILE}``。
 *
 * @param bookName - 书名
 * @param baseDir - 参数
 * @returns 拼接后的 vault/插件相对路径
 */
export function kbBookWritingTechniquesFile(bookName: string, baseDir?: string): string { return `${kbBookDir(bookName, baseDir)}/${KB_WRITING_TECHNIQUES_FILE}`; }
/**
 * kbBookStructureBreakdownFile：返回路径 ``${kbBookDir(bookName, baseDir)}/${KB_STRUCTURE_BREAKDOWN_FILE}``。
 *
 * @param bookName - 书名
 * @param baseDir - 参数
 * @returns 拼接后的 vault/插件相对路径
 */
export function kbBookStructureBreakdownFile(bookName: string, baseDir?: string): string { return `${kbBookDir(bookName, baseDir)}/${KB_STRUCTURE_BREAKDOWN_FILE}`; }
/**
 * kbBookCharacterExtractionFile：返回路径 ``${kbBookDir(bookName, baseDir)}/${KB_CHARACTER_EXTRACTION_FILE}``。
 *
 * @param bookName - 书名
 * @param baseDir - 参数
 * @returns 拼接后的 vault/插件相对路径
 */
export function kbBookCharacterExtractionFile(bookName: string, baseDir?: string): string { return `${kbBookDir(bookName, baseDir)}/${KB_CHARACTER_EXTRACTION_FILE}`; }
/**
 * kbBookForeshadowDBFile：返回路径 ``${kbBookDir(bookName, baseDir)}/${KB_FORESHADOW_DB_FILE}``。
 *
 * @param bookName - 书名
 * @param baseDir - 参数
 * @returns 拼接后的 vault/插件相对路径
 */
export function kbBookForeshadowDBFile(bookName: string, baseDir?: string): string { return `${kbBookDir(bookName, baseDir)}/${KB_FORESHADOW_DB_FILE}`; }
/**
 * kbBookCommercialAnalysisFile：返回路径 ``${kbBookDir(bookName, baseDir)}/${KB_COMMERCIAL_ANALYSIS_FILE}``。
 *
 * @param bookName - 书名
 * @param baseDir - 参数
 * @returns 拼接后的 vault/插件相对路径
 */
export function kbBookCommercialAnalysisFile(bookName: string, baseDir?: string): string { return `${kbBookDir(bookName, baseDir)}/${KB_COMMERCIAL_ANALYSIS_FILE}`; }
/**
 * kbBookReadabilityAnalysisFile：返回路径 ``${kbBookDir(bookName, baseDir)}/${KB_READABILITY_ANALYSIS_FILE}``。
 *
 * @param bookName - 书名
 * @param baseDir - 参数
 * @returns 拼接后的 vault/插件相对路径
 */
export function kbBookReadabilityAnalysisFile(bookName: string, baseDir?: string): string { return `${kbBookDir(bookName, baseDir)}/${KB_READABILITY_ANALYSIS_FILE}`; }
/**
 * kbBookBreakdownLogFile：返回路径 ``${kbBookDir(bookName, baseDir)}/${KB_BREAKDOWN_LOG_FILE}``。
 *
 * @param bookName - 书名
 * @param baseDir - 参数
 * @returns 拼接后的 vault/插件相对路径
 */
export function kbBookBreakdownLogFile(bookName: string, baseDir?: string): string { return `${kbBookDir(bookName, baseDir)}/${KB_BREAKDOWN_LOG_FILE}`; }
/**
 * kbVectorsDir：返回路径 ``${pluginDataDir()}/${KB_VECTORS_DIR}``。
 *
 * @returns 拼接后的 vault/插件相对路径
 */
export function kbVectorsDir(): string { return `${pluginDataDir()}/${KB_VECTORS_DIR}`; }
/**
 * kbImportHistoryFile：返回路径 ``${kbConfigDir(baseDir)}/${KB_IMPORT_HISTORY_FILE}``。
 *
 * @param baseDir - 参数
 * @returns 拼接后的 vault/插件相对路径
 */
export function kbImportHistoryFile(baseDir?: string): string { return `${kbConfigDir(baseDir)}/${KB_IMPORT_HISTORY_FILE}`; }
/**
 * kbImportPresetsFile：返回路径 ``${kbConfigDir(baseDir)}/${KB_IMPORT_PRESETS_FILE}``。
 *
 * @param baseDir - 参数
 * @returns 拼接后的 vault/插件相对路径
 */
export function kbImportPresetsFile(baseDir?: string): string { return `${kbConfigDir(baseDir)}/${KB_IMPORT_PRESETS_FILE}`; }
/**
 * kbGenreCorpusOverridesFile：题材语料学习/用户覆盖层文件路径。
 *
 * @param baseDir - 基础目录
 * @returns 拼接后的 vault 相对路径
 */
export function kbGenreCorpusOverridesFile(baseDir?: string): string { return `${kbConfigDir(baseDir)}/${KB_GENRE_CORPUS_OVERRIDES_FILE}`; }

// ============================================================
// 17. 版本管理
// ============================================================
/** 项目内版本目录 */
export const PROJECT_VERSIONS_DIR = '_versions';
/** 版本索引文件名 */
export const VERSION_INDEX_FILE = 'versions.json';
/** 回滚历史文件名 */
export const ROLLBACK_HISTORY_FILE = 'rollback-history.json';

/**
 * 项目内版本根目录
 *
 * @param project - 项目（路径或对象）
 * @returns 版本目录路径
 */
export function pjVersionsDir(project: string): string { return `${project}/${PROJECT_VERSIONS_DIR}`; }

/**
 * 允许进入版本目录的内容类型白名单（S3-16）。
 *
 * `contentType` 会直接拼进写盘路径；旧实现不校验，传 `../../evil` 即可越界。
 * 与 `shared/version-types.ts` 的 `ContentType` 联合类型保持一致。
 */
const SAFE_CONTENT_TYPES = new Set(['chapter', 'outline', 'worldview', 'character', 'setting']);

/**
 * 某内容类型的版本目录
 *
 * S3-16：非白名单值回退 `chapter`，保证返回值始终落在版本目录内。
 *
 * @param project - 项目（路径或对象）
 * @param contentType - 内容类型
 * @returns 文本结果
 */
export function pjContentTypeVersionsDir(project: string, contentType: string): string {
    const safeType = SAFE_CONTENT_TYPES.has(contentType) ? contentType : 'chapter';
    return `${pjVersionsDir(project)}/${safeType}`;
}

/**
 * 某内容的版本目录（按内容 key 分目录）
 *
 * @param project - 项目（路径或对象）
 * @param contentType - 内容类型
 * @param contentKey - 内容键
 * @returns 文本结果
 */
export function pjContentVersionsDir(project: string, contentType: string, contentKey: string): string {
    const safeKey = contentKey.replace(/[\\/:*?"<>|]/g, '_');
    return `${pjContentTypeVersionsDir(project, contentType)}/${safeKey}`;
}

// 项目 ID 唯一实现：shared/project-catalog.ts。保留薄包装兼容既有 import。
import { projectIdFromPath as projectIdFromPathImpl } from './project-catalog';
/**
 * 从项目内任意路径推断项目 ID。
 *
 * @param filePath - vault 相对路径
 * @returns 项目 ID
 */
export function projectIdFromPath(filePath: string): string {
    return projectIdFromPathImpl(filePath);
}

/** 从正文/步骤路径反解出的章节定位 */
export interface ChapterLocation {
    project: string;
    volume: string;
    chapterNum: number;
    chapterName: string;
}

/**
 * 章节路径的单一解析入口（B2）。
 *
 * 旧实现有三份：core/command-registry 只认「第N章_正文.md」，
 * main.ts 允许带标题，ui/full-writer-utils 用 `split('/')[0]` 取项目
 * （v4 结构下会把「长篇小说」当项目）。这里统一：
 *   - 正文：<项目>/03-大纲与章节/正文/第N卷/第M章[_标题]_正文.md
 *   - 步骤：<项目>/03-大纲与章节/步骤结果/第N卷/第M章/...
 * 其它路径返回 null，由调用方决定回退。
 * @param filePath - 文件路径
  * @returns ChapterLocation 或 null
 */
export function parseChapterLocation(filePath: string): ChapterLocation | null {
    const path = String(filePath || '').replace(/\\/g, '/');
    if (!path) return null;

    const body = path.match(/^(.+?)\/03-大纲与章节\/正文\/(第(\d+)卷)\/(第(\d+)章)(?:_[^/]*)?_正文\.md$/);
    if (body) {
        const chapterNum = parseInt(body[5], 10);
        if (!Number.isFinite(chapterNum)) return null;
        return {
            project: body[1],
            volume: body[2],
            chapterNum,
            chapterName: `第${chapterNum}章`,
        };
    }

    const step = path.match(/^(.+?)\/03-大纲与章节\/步骤结果\/(第(\d+)卷)\/(第(\d+)章)(?:\/|$)/);
    if (step) {
        const chapterNum = parseInt(step[5], 10);
        if (!Number.isFinite(chapterNum)) return null;
        return {
            project: step[1],
            volume: step[2],
            chapterNum,
            chapterName: `第${chapterNum}章`,
        };
    }

    return null;
}

/**
 * 版本索引文件路径
 *
 * @param project - 项目（路径或对象）
 * @param contentType - 内容类型
 * @param contentKey - 内容键
 * @returns 文本结果
 */
export function pjVersionIndexFile(project: string, contentType: string, contentKey: string): string {
    return `${pjContentVersionsDir(project, contentType, contentKey)}/${VERSION_INDEX_FILE}`;
}

/**
 * 具体版本内容文件路径
 *
 * @param project - 项目（路径或对象）
 * @param contentType - 内容类型
 * @param contentKey - 内容键
 * @param versionId - 版本ID
 * @returns 文本结果
 */
export function pjVersionContentFile(project: string, contentType: string, contentKey: string, versionId: string): string {
    return `${pjContentVersionsDir(project, contentType, contentKey)}/${versionId}.md`;
}

/**
 * 回滚历史文件路径
 *
 * @param project - 项目（路径或对象）
 * @returns 文本结果
 */
export function pjRollbackHistoryFile(project: string): string {
    return `${pjVersionsDir(project)}/${ROLLBACK_HISTORY_FILE}`;
}

/**
 * 插件数据目录中的版本目录（备用存储位置）。
 *
 * @returns 版本目录路径
 */
export function pluginVersionsDir(): string { return `${pluginDataDir()}/versions`; }


/**
 * 目标（goal）目录。
 *
 * @param project - 项目路径
 * @returns vault 相对路径
 */
export function pjGoalDir(project: string) { return `${project}/04-项目总控/goal`; }

/**
 * ID 登记表文件路径。
 *
 * @param project - 项目路径
 * @returns vault 相对路径
 */
export function pjIdRegistryFile(project: string) { return `${project}/04-项目总控/ID登记表.json`; }

/** 作品信息文件名（项目身份文件之一） */
export const PROJECT_INFO_FILE = '作品信息.md';

/**
 * 作品信息文件的字段标签。
 *
 * 这些标签是与 `作品信息.md` 模板逐行匹配的解析键，不是界面文案：
 * 迁到 i18n 会让填写逻辑失去落点，因此在 shared 层集中声明。
 */
export const PROJECT_INFO_FIELDS = {
    summary: '简介',
    type: '类型',
    targetWords: '目标字数',
    startDate: '开始日期',
} as const;

/**
 * 作品信息文件路径。
 *
 * @param project - 项目路径
 * @returns vault 相对路径
 */
export function pjProjectInfoFile(project: string): string { return `${project}/${PROJECT_INFO_FILE}`; }

// ============================================================
// 知识库导入：排除插件内部产物（AR77 缺陷 132）
// ============================================================

/**
 * 不属于「可导入参考书籍」的路径片段。
 *
 * 真实实测：知识库「导入书籍 → 从 Vault 选择文件」的候选列表有 **12,268 条**，
 * 绝大多数是插件自己生成的内部产物——版本快照（`v_mxb9t00h_iog1km.md`）、
 * 步骤结果、派生看板、系统模板等。用户面对这个列表完全无法判断该选哪个文件。
 *
 * 这些是**路径数据**（目录名就是磁盘上的真实名字），不是界面文案，
 * 因此放在 shared 层而不是 ui 层——翻译它们会让判据直接失效。
 */
export const NON_BOOK_PATH_SEGMENTS: readonly string[] = [
    '_versions',          // 版本快照（v_xxx.md）
    '步骤结果',            // 各步骤产物
    '04-项目总控',         // 派生看板/索引/规划/诊断
    '00-系统模板',         // 模板
    '.pending',           // 待确认区
    '.看板',              // Bases 看板
    'knowledge-corpus',   // 知识库自身存储
    'prompts',            // 提示词模板目录（含 README）
    'node_modules',
    'vendor',             // 第三方代码自带的 README/文档
];

/** 可导入书籍的最小体积（字节）：README/占位/派生标记不可能是参考书籍 */
export const MIN_BOOK_BYTES = 500;

/**
 * 内部产物文件名形态（版本快照 `v_mxb9t00h_iog1km.md` 之类）。
 *
 * 只按「v_ + 8 位以上英数 + _ + 英数」这种紧凑形态判断，
 * 避免误伤用户自己命名的 `v_我的笔记.md`。
 */
const VERSION_SNAPSHOT_NAME = /^v_[a-z0-9]{8,}_[a-z0-9]+$/i;

/** 判断所需的文件形状（与 TFile / 预览替身兼容） */
export interface BookFileLike {
    name?: string;
    basename?: string;
    path?: string;
    /** 字节数（可选；缺省时不做体积过滤） */
    size?: number;
}

/**
 * 判断一个文件是否属于「插件内部产物」而非可导入书籍。
 *
 * 三条判据（命中任一即排除）：路径片段 / 体积过小 / 版本快照文件名形态。
 *
 * @param file - 候选文件
 * @returns 是否应排除
 * @example
 * isInternalArtifact({ path: 'x/甲/_versions/chapter/v_mxb9t00h_iog1km.md', basename: 'v_mxb9t00h_iog1km' }) // true
 */
export function isInternalArtifact(file: BookFileLike): boolean {
    const path = String(file.path ?? '').split('\\').join('/');
    if (path) {
        const segments = path.split('/');
        if (NON_BOOK_PATH_SEGMENTS.some(segment => segments.includes(segment))) return true;
    }
    if (typeof file.size === 'number' && file.size >= 0 && file.size < MIN_BOOK_BYTES) return true;
    const name = String(file.basename ?? file.name ?? '').replace(/\.(md|txt)$/i, '');
    return VERSION_SNAPSHOT_NAME.test(name);
}
