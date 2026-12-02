/**
 * model-picker.ts — 协同写作「渠道 → 模型」选择器的纯逻辑（2026-12-02）
 *
 * 背景：控制台原来的模型按钮只做「本地 ↔ 云端」二态翻转，云端固定用
 * `coWriteCloudProvider`。用户已接入多个渠道/模型，但控制台没有选择入口，
 * 表现为「多模型只能用这一个」。
 *
 * 本模块只负责纯计算（可选渠道、可选模型、当前选中项、写入后的设置补丁），
 * DOM 与弹层由视图装配——便于单测锁定「预设渠道也要出现在列表里」这条约束。
 */

/** 选择器需要的 provider 形状（与 `plugin.getAllProviders()` 对齐）。 */
export interface PickerProvider {
    id: string;
    name: string;
    models: string[];
    sourceType?: 'local' | 'cloud';
    isHidden?: boolean;
}

/** 选择器需要的设置子集。 */
export interface PickerSettings {
    coWriteModelMode?: string;
    coWriteCloudProvider?: string;
    coWriteCloudModel?: string;
    coWriteModel?: string;
}

/** 一个可选项：渠道 + 该渠道下的全部模型。 */
export interface PickerChannel {
    id: string;
    name: string;
    isLocal: boolean;
    models: string[];
}

/**
 * 把 provider 列表整理成选择器渠道列表。
 *
 * 约束：
 * - 隐藏渠道不出现（用户主动隐藏的，不该在选择器里复活）；
 * - 没有模型的渠道不出现（选了也没法用）；
 * - 本地渠道排在前面，云端按原顺序——本地是协同写作的低延迟默认；
 * - 同名渠道不同 id 都保留（自定义与预设可能重名）。
 *
 * @param providers - `plugin.getAllProviders()` 结果
 * @returns 渠道列表（可能为空）
 * @example
 * ```ts
 * buildPickerChannels([{ id: 'deepseek', name: 'DeepSeek 官网', models: ['deepseek-v4-flash'], sourceType: 'cloud' }]);
 * // => [{ id: 'deepseek', name: 'DeepSeek 官网', isLocal: false, models: ['deepseek-v4-flash'] }]
 * ```
 */
export function buildPickerChannels(providers: PickerProvider[] | undefined): PickerChannel[] {
    if (!Array.isArray(providers)) return [];
    const channels: PickerChannel[] = [];
    for (const p of providers) {
        if (!p || typeof p.id !== 'string' || !p.id) continue;
        if (p.isHidden) continue;
        const models = Array.isArray(p.models) ? p.models.filter((m) => typeof m === 'string' && m) : [];
        if (models.length === 0) continue;
        channels.push({
            id: p.id,
            name: p.name || p.id,
            isLocal: p.sourceType === 'local',
            models,
        });
    }
    // 本地优先，其余保持原顺序（稳定排序）
    return channels.sort((a, b) => Number(b.isLocal) - Number(a.isLocal));
}

/**
 * 解析当前生效的选中项，用于打开弹层时高亮。
 *
 * 云端模式下 provider 为空视为「未选渠道」；模型为空表示跟随渠道默认。
 *
 * @param settings - 协同写作模型设置
 * @returns 当前选中渠道与模型
 * @example
 * ```ts
 * resolvePickerSelection({ coWriteModelMode: 'cloud', coWriteCloudProvider: 'deepseek', coWriteCloudModel: 'deepseek-v4-pro' });
 * // => { isLocal: false, providerId: 'deepseek', model: 'deepseek-v4-pro' }
 * ```
 */
export function resolvePickerSelection(settings: PickerSettings | undefined): {
    isLocal: boolean;
    providerId: string;
    model: string;
} {
    if (!settings) return { isLocal: true, providerId: '', model: '' };
    const isLocal = (settings.coWriteModelMode || 'local') !== 'cloud';
    return {
        isLocal,
        providerId: isLocal ? '' : (settings.coWriteCloudProvider || ''),
        model: isLocal ? (settings.coWriteModel || '') : (settings.coWriteCloudModel || ''),
    };
}

/**
 * 生成「选中某个渠道的某个模型」需要的设置补丁。
 *
 * 只写与所选渠道相关的字段：切到本地时必须清空云端渠道/模型，
 * 否则引擎的 `resolveEffectiveCoWriteMode` 仍有云端残留，
 * 下次打开弹层会高亮错项。
 *
 * @param channelId - 选中的渠道 ID
 * @param model - 选中的模型名；空串表示跟随渠道默认
 * @param isLocal - 该渠道是否为本地
 * @returns 需要写回 settings 的字段
 * @example
 * ```ts
 * buildSelectionPatch('deepseek', 'deepseek-v4-pro', false);
 * // => { coWriteModelMode: 'cloud', coWriteCloudProvider: 'deepseek', coWriteCloudModel: 'deepseek-v4-pro' }
 * ```
 */
export function buildSelectionPatch(
    channelId: string,
    model: string,
    isLocal: boolean,
): PickerSettings {
    if (isLocal) {
        return {
            coWriteModelMode: 'local',
            coWriteModel: model,
            coWriteCloudProvider: '',
            coWriteCloudModel: '',
        };
    }
    return {
        coWriteModelMode: 'cloud',
        coWriteCloudProvider: channelId,
        coWriteCloudModel: model,
    };
}

/**
 * 生成按钮文案：显示当前渠道 + 模型，让用户一眼知道用的是哪个。
 *
 * @param settings - 设置
 * @param providers - provider 列表（用于把 id 换成可读名）
 * @param labels - 需要本地化的片段
 * @returns 按钮文字
 * @example
 * ```ts
 * buildPickerButtonLabel({ coWriteModelMode: 'cloud', coWriteCloudProvider: 'deepseek', coWriteCloudModel: 'deepseek-v4-pro' },
 *   [{ id: 'deepseek', name: 'DeepSeek 官网', models: ['deepseek-v4-pro'] }],
 *   { local: '🖥 本地', unset: '☁ 未配置', localModel: '🖥 本地模型' });
 * // => '☁ DeepSeek 官网 · deepseek-v4-pro'
 * ```
 */
export function buildPickerButtonLabel(
    settings: PickerSettings | undefined,
    providers: PickerProvider[] | undefined,
    labels: { local: string; unset: string; localModel: string },
): string {
    const sel = resolvePickerSelection(settings);
    if (sel.isLocal) {
        const name = sel.model || labels.localModel;
        return `${labels.local} · ${name}`;
    }
    if (!sel.providerId) return labels.unset;
    const providerName = providers?.find((p) => p.id === sel.providerId)?.name || sel.providerId;
    return sel.model ? `☁ ${providerName} · ${sel.model}` : `☁ ${providerName}`;
}
