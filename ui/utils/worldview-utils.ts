import { WORLDVIEW_TYPE_PATTERNS, WORLDVIEW_FORBIDDEN_MAP } from '@/shared/semantic-keywords';

/**
 * worldview-utils.ts — 世界观元数据提取工具
 * 从 full-writer-view.ts 提取，消解与 batch-chapters-modal / write-chapter-modal 的循环依赖。
 * 纯函数，无外部依赖。
 *
 * 循环依赖链（已消解）：
 *   链1: full-writer-view → unified-workspace → write-chapter-modal → extractWorldviewMeta → full-writer-view
 *   链2: full-writer-view → sidebar-component → write-chapter-modal → extractWorldviewMeta → full-writer-view
 *   链3: full-writer-view → sidebar-component → batch-chapters-modal → extractWorldviewMeta → full-writer-view
 *
 * @param rawWorldview - 原始世界观
 * @returns 世界观元信息
 */

export function extractWorldviewMeta(rawWorldview: string): {
    worldType: string;
    worldEra: string;
    forbiddenElements: string;
    powerSystem: string;
    fallbackSettingLib: string;
} {
    const text = rawWorldview || '';
    const result = {
        worldType: '',
        worldEra: '',
        forbiddenElements: '',
        powerSystem: '',
        fallbackSettingLib: '',
    };

    if (!text.trim()) return result;

    // 从标题或内容提取世界类型
    //
    // AR77 缺陷 208：题材判定必须**排除「禁止/禁忌」段落**。
    //
    // 旧实现全文 `includes` 首个命中，实测自我毒化：
    //   科幻稿写「禁忌：飞剑、仙气、修仙体系、魔法」
    //   → 命中「修仙」判为修仙题材
    //   → 再由 forbiddenMap 把「手机、电脑、汽车」写成禁忌注入 prompt
    //   → 模型被告知「这是一个没有现代科技的修仙世界」，与稿子完全相反
    //
    // 修法两级：
    // 1. 优先读结构化字段（`题材：X` / `类型：X`）；
    // 2. 回退关键词时，先剥掉「禁止/禁忌/不要/避免」段落再扫。
    //
    // 词表已移到 `shared/semantic-keywords.ts`（语义判定词表统一注册表）：
    // 它是跨层数据，不是界面文案；放 ui 会被 check:i18n 当中文字面量计数。
    const typePatterns = WORLDVIEW_TYPE_PATTERNS;

    // 1. 结构化字段优先（最可靠）
    const explicitType = text.match(/(?:题材|类型|世界类型|小说类型)[：:]\s*([^\n%%]{1,20})/);
    if (explicitType) {
        const declared = explicitType[1].trim();
        const hit = typePatterns.find(p => p.keys.some(k => declared.includes(k)));
        if (hit) result.worldType = hit.type;
    }

    // 2. 关键词回退：剥掉「禁止/禁忌」段落，避免把「禁止修仙」读成「是修仙」
    if (!result.worldType) {
        let positiveText = text;
        // 剔除「## 禁忌」这类整段
        const negHeading = /^#{1,6}\s*(?:禁忌|禁止|避免|不要|不得|禁止要素|排除项)[^\n]*$/m;
        const negIdx = positiveText.search(negHeading);
        if (negIdx >= 0) {
            const after = positiveText.slice(negIdx);
            const rest = after.slice(after.indexOf('\n') + 1);
            const nextHeadingRel = rest.search(/^#{1,6}\s/m);
            positiveText = positiveText.slice(0, negIdx)
                + (nextHeadingRel >= 0 ? rest.slice(nextHeadingRel) : '');
        }
        // 剔除单行「禁止：…」/「禁忌：…」
        positiveText = positiveText.replace(/^(?:禁忌|禁止|避免|不要|不得)[：:].*$/gm, '');

        for (const { keys, type } of typePatterns) {
            for (const k of keys) {
                if (positiveText.includes(k)) {
                    result.worldType = type;
                    break;
                }
            }
            if (result.worldType) break;
        }
    }

    // 提取时代背景
    const eraMatch = text.match(/(?:时代背景|时代|背景)[：:]\s*(.+?)(?:\n|%%)/);
    if (eraMatch) {
        result.worldEra = eraMatch[1].trim().slice(0, 200);
    } else {
        // 回退：取第一段作为时代背景
        const firstPara = text.match(/^#.+?\n\n(.+?)(?:\n\n|%%)/s);
        if (firstPara) {
            result.worldEra = firstPara[1].trim().slice(0, 200);
        }
    }

    // 提取力量体系
    const powerMatch = text.match(/(?:力量体系|修炼体系|等级体系|等级|境界)[：:]\s*([\s\S]+?)(?=\n##|\n#|%%)/);
    if (powerMatch) {
        result.powerSystem = powerMatch[1].trim().slice(0, 500);
    }

    // 根据世界类型生成禁用要素（词表在 shared，见文件头说明）
    result.forbiddenElements = WORLDVIEW_FORBIDDEN_MAP[result.worldType] || '';

    // 从世界观提取设定库回退内容（力量体系、世界架构、时代背景相关段落）
    const sections: string[] = [];
    const headers = ['力量体系', '世界架构', '时代背景', '世界观基础', '核心设定', '世界背景'];
    for (const h of headers) {
        const re = new RegExp(`##\\s*${h}[\\s\\S]*?(?=\n##|%%)`, 'i');
        const m = text.match(re);
        if (m) sections.push(m[0].trim().slice(0, 800));
    }
    if (sections.length === 0) {
        result.fallbackSettingLib = text.slice(0, 2000);
    } else {
        result.fallbackSettingLib = sections.join('\n\n');
    }

    return result;
}
