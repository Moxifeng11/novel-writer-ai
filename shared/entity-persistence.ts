import { App, TFile, TFolder, type TAbstractFile } from 'obsidian';
import {
    pjCharsDir,
    pjFactionsDir,
    pjItemsDir,
    pjLocsDir,
    sanitizeName,
    SUBDIR_CHARS,
    SUBDIR_FACTIONS,
    SUBDIR_ITEMS,
    SUBDIR_LOCS,
} from './paths';
import { FRONTMATTER_BLOCK_PATTERN } from './frontmatter';
import {
    validateCharacterOutput,
    validateFactionOutput,
    validateItemOutput,
    validateLocationOutput,
    type ValidationResult,
} from './template-validator';

/**
 * 实体落盘统一入口。
 *
 * 背景：人物/势力/地点/物品的生成分别散落在四个独立模态、统一生成模态与工作台向导中，
 * 保存行为不一致（有的只新建、有的直接覆盖、有的不补 frontmatter），
 * 导致同名实体被静默丢弃或互相覆盖。此处收敛为单一契约：
 *
 * - 路径统一走 shared/paths 的 `sanitizeName`
 * - 缺 frontmatter 时补 tags 与名称字段
 * - 同名且内容相同 → 跳过（幂等）
 * - 同名但内容不同 → 另存为「名称（2）」…（同名分身/不同角色不互相覆盖）
 */
export type EntityKind = 'characters' | 'factions' | 'locations' | 'items';

/**
 * EntitySaveInput 类型定义。
 */
export interface EntitySaveInput {
    name: string;
    content: string;
}

/**
 * 单个实体的落盘结果状态。
 */
export type EntitySaveItemStatus = 'created' | 'renamed' | 'skipped' | 'failed';

/** 每个输入实体的真实落盘记录（调用方不得再自行拼路径） */
export interface EntitySaveItem {
    /** 输入/AI 提取的原始名称 */
    name: string;
    /** 实际文件名（不含 .md）；失败时为 null */
    savedAs: string | null;
    /** 实际 vault 相对路径；失败时为 null */
    savedPath: string | null;
    status: EntitySaveItemStatus;
    error?: string;
}

/**
 * 一次批量保存的汇总结果。
 */
export interface EntitySaveOutcome {
    /** 新建成功的实体名 */
    saved: string[];
    /** 因同名而另存副本的实体 */
    renamed: Array<{ name: string; savedAs: string }>;
    /** 同名且内容完全一致，未重复写入 */
    skipped: string[];
    /** 保存失败 */
    failed: Array<{ name: string; error: string }>;
    /** 每个输入实体的真实路径；顺序与输入一致 */
    items: EntitySaveItem[];
}

interface EntityKindMeta {
    label: string;
    tag: string;
    nameKey: string;
    dir: (project: string) => string;
}

const KIND_META: Record<EntityKind, EntityKindMeta> = {
    characters: { label: '人物', tag: '人物', nameKey: '姓名', dir: pjCharsDir },
    factions: { label: '势力', tag: '势力', nameKey: '名称', dir: pjFactionsDir },
    locations: { label: '地点', tag: '地点', nameKey: '名称', dir: pjLocsDir },
    items: { label: '物品功法', tag: '物品功法', nameKey: '名称', dir: pjItemsDir },
};

/** 文件系统大小写不敏感近似键（NFC + 小写） */
function canonicalFileKey(fileName: string): string {
    return fileName.normalize('NFC').toLowerCase();
}

/** 同名副本上限，避免异常数据导致无限探测 */
const MAX_DUPLICATE_INDEX = 100;

/** 单次保存上限，防止误触发导致大量文件落盘 */
const MAX_SAVE_COUNT = 200;

/**
 * SaveEntitiesOptions 类型定义。
 */
export interface SaveEntitiesOptions {
    /** 是否拒绝不完整实体（默认 true：缺字段/空分节一律不落盘） */
    requireComplete?: boolean;
}

const VALIDATORS: Record<EntityKind, (content: string) => ValidationResult> = {
    characters: validateCharacterOutput,
    factions: validateFactionOutput,
    locations: validateLocationOutput,
    items: validateItemOutput,
};

/**
 * 按实体类型校验内容完整性
 *
 * @param kind - 种类
 * @param content - 内容
  * @returns ValidationResult 实例
 */
export function validateEntityContent(kind: EntityKind, content: string): ValidationResult {
    return VALIDATORS[kind](content);
}

/**
 * 获取实体种类标签。
 * @param kind - 种类
 * @returns 文本结果
 */
export function getEntityKindLabel(kind: EntityKind): string {
    return KIND_META[kind].label;
}

/** 实体目录（相对项目，如 01-世界架构/人物）→ 实体种类；非实体目录返回 null */
const DIR_KINDS: Readonly<Record<string, EntityKind>> = {
    [SUBDIR_CHARS]: 'characters',
    [SUBDIR_FACTIONS]: 'factions',
    [SUBDIR_LOCS]: 'locations',
    [SUBDIR_ITEMS]: 'items',
};

/**
 * 实体目录 → frontmatter 名称键（与 KIND_META 的唯一真源保持一致）
 *
 * 人物卡模板用「姓名」，势力/地点/物品用「名称」；未知目录按「名称」处理（保持旧行为）。
 * @param dir - 相对项目的实体目录，如 `01-世界架构/人物`
 * @returns frontmatter 名称键
 */
export function entityNameKeyForDir(dir: string): '姓名' | '名称' {
    const kind = DIR_KINDS[dir];
    const nameKey = kind ? KIND_META[kind].nameKey : '名称';
    return nameKey === '姓名' ? '姓名' : '名称';
}

/**
 * 读取实体卡 frontmatter 里的实体名称。
 *
 * 这是「实体名提取」的唯一真源，供正文落盘（涉及人物/地点/势力/物品功法）、
 * 修正稿回写、润色编辑器高亮、实体状态同步等所有需要「卡 → 名称」的链路复用。
 *
 * - 边界识别复用 shared/frontmatter 的正则：外部编辑器另存的 CRLF / BOM 卡不再整卡丢失
 * - 值清洗：去掉 YAML 行内注释与包裹引号（saveEntities 补姓名用 JSON.stringify，会写成 `姓名: "林昭"`，
 *   旧提取器把引号一起当名字，正文 includes 恒 false）
 * - 人物卡优先「姓名」，兼容仓储序列化同时写的 `name`；其余实体优先「名称」
 *
 * @param content - 实体卡原文
 * @param nameKey - 该实体类型的名称键（见 entityNameKeyForDir）
 * @returns 实体名称；无 frontmatter / 无名称字段 / 值为空时返回空串
 */
export function readEntityName(content: string, nameKey: '姓名' | '名称'): string {
    const match = content.match(FRONTMATTER_BLOCK_PATTERN);
    if (!match) return '';
    const inner = match[1] ?? '';
    const aliases = nameKey === '姓名' ? ['姓名', 'name', '名称'] : ['名称', 'name', '姓名'];
    for (const alias of aliases) {
        // 键名后必须紧跟冒号：`姓名备注: xxx` 不能被当成 `姓名`
        const lineMatch = inner.match(new RegExp(`^${alias}[ \\t]*[:：][ \\t]*(.*)$`, 'm'));
        if (!lineMatch) continue;
        const name = cleanYamlScalarName(lineMatch[1]);
        if (name) return name;
    }
    return '';
}

/**
 * 清洗 frontmatter 标量值：去包裹引号 / 「」、反转义、剥未加引号时的行尾注释。
 *
 * 顺序很重要：YAML 里引号内的 `#` 是普通字符（`姓名: "林 #1"`），
 * 必须先识别包裹再去注释；反过来会把值截成 `"林` 并丢掉闭合引号。
 */
function cleanYamlScalarName(raw: string): string {
    const value = String(raw ?? '').trim();
    if (value.length >= 2) {
        const first = value[0];
        const last = value[value.length - 1];
        if (first === '"' && last === '"') {
            try {
                return String(JSON.parse(value)).trim();
            } catch {
                return value.slice(1, -1).trim();
            }
        }
        if (first === "'" && last === "'") {
            return value.slice(1, -1).replace(/''/g, "'").trim();
        }
        // 旧实现兼容「」包裹（AI 生成的设定文里常见）；只剥一层成对括号
        if (first === '「' && last === '」') {
            return value.slice(1, -1).trim();
        }
    }
    // 未加引号：YAML 行内注释从「空白 + #」开始
    return value.replace(/\s+#.*$/, '').trim();
}

/**
 * 改写实体卡 frontmatter 里的名称字段（保留文件其余内容与行尾风格）
 *
 * - 边界识别复用 shared/frontmatter 的正则（容忍 BOM / CRLF / 闭合行尾随空格）
 * - 人物卡同时更新 `姓名` 与 `name`：仓储序列化会同时写两键，只改一个会让旧值继续生效
 * - 替换一律用函数式 replacer，名称里的 `$&` / `$1` 按字面写入
 * - 无 frontmatter 时在文件头补最小 frontmatter
 *
 * @param content - 实体卡原文
 * @param newName - 新名称
 * @param nameKey - 该实体类型的名称键（见 entityNameKeyForDir）
 * @returns 改写后的原文；名称字段缺失时追加在 frontmatter 末尾
 */
export function updateEntityNameField(content: string, newName: string, nameKey: '姓名' | '名称'): string {
    const match = content.match(FRONTMATTER_BLOCK_PATTERN);
    if (!match) {
        return `---\n${nameKey}: ${newName}\n---\n\n${content}`;
    }
    const whole = match[0];
    const inner = match[1] ?? '';
    // 开/闭分隔行原样保留（含 BOM、CRLF、闭合行尾随空格）
    const firstNewline = content.indexOf('\n');
    const head = content.slice(0, firstNewline + 1);
    const tail = whole.slice(head.length + inner.length);
    const eol = inner.includes('\r\n') ? '\r\n' : '\n';
    const isCharacter = nameKey === '姓名';
    const replaced = { primary: false, english: false };
    const lines = inner === '' ? [] : inner.split(/\r?\n/);
    const updated = lines.map((line) => {
        // 只处理顶格键，避免改到 character_core 等缩进嵌套字段
        const keyMatch = line.match(/^([^:\s][^:]*?)\s*[:：]/);
        if (!keyMatch) return line;
        const key = keyMatch[1].trim();
        if (!replaced.primary && (key === '姓名' || key === '名称')) {
            replaced.primary = true;
            return `${nameKey}: ${newName}`;
        }
        if (!replaced.english && isCharacter && key === 'name') {
            replaced.english = true;
            return `name: ${newName}`;
        }
        return line;
    });
    if (!replaced.primary) updated.push(`${nameKey}: ${newName}`);
    const rebuilt = head + updated.join(eol) + tail;
    return content.slice(0, content.indexOf(whole)) + rebuilt + content.slice(whole.length);
}

/**
 * 缺少 frontmatter 时补齐最小可用字段，保证实体可被检索与渲染
 *
 * @param content - 内容
 * @param name - 名称
 * @param kind - 种类
 * @returns 文本结果
 */
export function normalizeEntityContent(content: string, name: string, kind: EntityKind): string {
    if (content.trimStart().startsWith('---')) return content;
    const meta = KIND_META[kind];
    return `---\ntags: [${meta.tag}]\n${meta.nameKey}: ${JSON.stringify(name)}\n---\n\n${content}`;
}

/**
 * formatSaveOutcome 函数。
 * @param outcome - 结果
 * @param kind - 种类
 * @returns 文本结果
 */
export function formatSaveOutcome(outcome: EntitySaveOutcome, kind: EntityKind): string {
    const label = KIND_META[kind].label;
    const parts: string[] = [`已新增 ${outcome.saved.length} 个${label}`];
    if (outcome.renamed.length > 0) {
        const sample = outcome.renamed
            .slice(0, 3)
            .map(r => `${r.name}→${r.savedAs}`)
            .join('、');
        parts.push(`同名另存 ${outcome.renamed.length} 个（${sample}${outcome.renamed.length > 3 ? ' 等' : ''}）`);
    }
    if (outcome.skipped.length > 0) parts.push(`内容相同跳过 ${outcome.skipped.length} 个`);
    if (outcome.failed.length > 0) {
        const sample = outcome.failed
            .slice(0, 2)
            .map(f => `${f.name}：${f.error}`)
            .join('；');
        parts.push(`失败 ${outcome.failed.length} 个（${sample}${outcome.failed.length > 2 ? ' 等' : ''}）`);
    }
    return parts.join('，');
}

/**
 * saveEntities 函数。
 * @param app - Obsidian 应用实例
 * @param project - 项目（路径或对象）
 * @param kind - 种类
 * @param entities - 实体列表
 * @param options - 配置项
  * @returns EntitySaveOutcome 实例
 */
export async function saveEntities(
    app: App,
    project: string,
    kind: EntityKind,
    entities: EntitySaveInput[],
    options: SaveEntitiesOptions = {}
): Promise<EntitySaveOutcome> {
    const meta = KIND_META[kind];
    const requireComplete = options.requireComplete !== false;
    const outcome: EntitySaveOutcome = { saved: [], renamed: [], skipped: [], failed: [], items: [] };
    const dirPath = meta.dir(project);

    const fail = (name: string, error: string): void => {
        outcome.failed.push({ name, error });
        outcome.items.push({ name, savedAs: null, savedPath: null, status: 'failed', error });
    };

    if (entities.length > MAX_SAVE_COUNT) {
        fail(`(${entities.length} 个实体)`, `单次保存数量超过上限 ${MAX_SAVE_COUNT}`);
        return outcome;
    }

    // 目录索引一次建立并随本批新建更新：大小写不敏感查重，批内同名也不会互相覆盖
    let dirIndex: Map<string, TAbstractFile> | null = null;
    const getDirIndex = (): Map<string, TAbstractFile> => {
        if (dirIndex) return dirIndex;
        dirIndex = new Map();
        const dir = app.vault.getAbstractFileByPath(dirPath);
        if (dir instanceof TFolder) {
            for (const child of dir.children) {
                dirIndex.set(canonicalFileKey(child.name), child);
            }
        } else {
            // 测试替身/索引未就绪：从全库文件表按目录过滤，仍能大小写不敏感查重
            const prefix = `${dirPath}/`;
            for (const file of app.vault.getFiles()) {
                if (!file.path.startsWith(prefix)) continue;
                if (file.path.slice(prefix.length).includes('/')) continue;
                dirIndex.set(canonicalFileKey(file.name), file);
            }
        }
        return dirIndex;
    };
    const findExisting = (baseName: string): TAbstractFile | null => {
        const key = canonicalFileKey(`${baseName}.md`);
        const indexed = getDirIndex().get(key);
        if (indexed) return indexed;
        // 目录不是 TFolder（测试替身/索引未就绪）时退回精确路径查询，并补进索引
        const direct = app.vault.getAbstractFileByPath(`${dirPath}/${baseName}.md`);
        if (direct) dirIndex?.set(key, direct);
        return direct;
    };
    const rememberCreated = (file: TFile): void => {
        dirIndex?.set(canonicalFileKey(file.name), file);
    };

    for (const entity of entities) {
        const name = entity.name?.trim();
        if (!name) {
            fail('(空名称)', '实体名称为空');
            continue;
        }

        const content = normalizeEntityContent(entity.content, name, kind);

        if (requireComplete) {
            const validation = VALIDATORS[kind](content);
            if (!validation.valid) {
                fail(name, `内容不完整，缺少：${validation.missingFields.slice(0, 8).join('、')}${validation.missingFields.length > 8 ? ' 等' : ''}`);
                continue;
            }
        }

        try {
            const baseName = sanitizeName(name);
            const existing = findExisting(baseName);

            if (existing instanceof TFile) {
                const current = await app.vault.read(existing);
                if (current.trim() === content.trim()) {
                    outcome.skipped.push(name);
                    outcome.items.push({
                        name,
                        savedAs: existing.basename,
                        savedPath: existing.path,
                        status: 'skipped',
                    });
                    continue;
                }

                let index = 2;
                let targetName = '';
                for (; index < MAX_DUPLICATE_INDEX; index++) {
                    // 追加「（2）」后仍可能超长，必须重新 sanitize
                    targetName = sanitizeName(`${name}（${index}）`);
                    if (!findExisting(targetName)) break;
                }
                if (index >= MAX_DUPLICATE_INDEX) {
                    fail(name, '同名副本数量超过上限');
                    continue;
                }

                const created = await app.vault.create(`${dirPath}/${targetName}.md`, content);
                rememberCreated(created);
                outcome.renamed.push({ name, savedAs: created.basename });
                outcome.items.push({
                    name,
                    savedAs: created.basename,
                    savedPath: created.path,
                    status: 'renamed',
                });
                continue;
            }

            if (existing) {
                fail(name, '目标路径已被文件夹占用');
                continue;
            }

            const created = await app.vault.create(`${dirPath}/${baseName}.md`, content);
            rememberCreated(created);
            outcome.saved.push(name);
            outcome.items.push({
                name,
                savedAs: created.basename,
                savedPath: created.path,
                status: 'created',
            });
        } catch (e) {
            fail(name, e instanceof Error ? e.message : String(e));
        }
    }

    return outcome;
}
