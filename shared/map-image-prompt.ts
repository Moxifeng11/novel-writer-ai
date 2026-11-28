/**
 * map-image-prompt.ts — 地图图片生成提示词（纯函数）
 *
 * 只拼提示词，不发请求；渠道/模型解析与落盘在 engine/image-generation-service.ts。
 * 目标是让地点卡现有字段就能生成一张可用的「设定集地图/场景插画」。
 */

/** 地图图片提示词输入 */
export interface MapImagePromptInput {
    /** 地点名 */
    name: string;
    /** 地点类型（世界/城市/区域/地点/路线） */
    type?: string;
    /** 所在区域 */
    region?: string;
    /** 描述 */
    description?: string;
    /** 地理特征 */
    geography?: string;
    /** 主要居民/势力 */
    residents?: string;
    /** 项目世界观摘要（可选） */
    worldview?: string;
    /** 画风（默认东方玄幻水墨） */
    style?: string;
}

/**
 * 构建地图图片提示词。
 *
 * @param input - 地点信息
 * @returns 可直接发给文生图模型的提示词
 * @example
 * buildMapImagePrompt({ name: '山门', type: '城市' })
 */
export function buildMapImagePrompt(input: MapImagePromptInput): string {
    const style = (input.style || '东方玄幻水墨、设定集地图插画、无文字、俯视/等距视角').trim();
    const facts: string[] = [`地点：${input.name}`];
    if (input.type) facts.push(`类型：${input.type}`);
    if (input.region) facts.push(`所在区域：${input.region}`);
    if (input.geography) facts.push(`地理特征：${input.geography}`);
    if (input.residents) facts.push(`主要居民/势力：${input.residents}`);
    if (input.description) facts.push(`描述：${input.description}`);
    if (input.worldview) facts.push(`世界观：${truncate(input.worldview, 300)}`);
    return `${style}。${facts.join('；')}。画面要能用于小说设定集：空间关系清楚、地标可辨认、色调统一；不要出现文字、水印、边框。`;
}

/** 截断（避免把整本世界观塞进生图提示词） */
function truncate(value: string, max: number): string {
    const text = value.replace(/\s+/g, ' ').trim();
    return text.length > max ? `${text.slice(0, max)}…` : text;
}
