/**
 * character-deconstructor.ts — 人物角色拆解器
 *
 * 功能：基于纯统计方法分析小说人物，提供角色识别、特征提取、
 *       关系网络、成长曲线等多维度人物分析结果
 * 性能：10万字取样 + async 协作式让出，避免长文本阻塞主线程
 */

import { kbBookCharacterExtractionFile } from '@/shared/paths';
import { isChineseChar, splitParagraphsWithoutTitles, blankChapterTitleLines, splitSentenceSpans } from '@/shared/text-utils';
import {
    computeCharacterScoreTops,
    computeCharacterRoleScore,
    computeCharacterImportanceScores,
    roleFromScore,
} from '@/shared/character-scoring';
import { mineFrequentStrings } from './entity-mining';
import { VectorEnhancer } from '@/engine/vector-enhancer';
import { WebnovelKnowledgeBase, GenreConfig } from '@/shared/webnovel-knowledge-base';
import { yieldToUI } from '@/shared/yield';
import { EMOTION_WORDS } from '@/engine/dimension-keywords';
import { GenreConfig as AdaptiveGenreConfig, GenreConfigRegistry } from '@/engine/genre';
import { LLMEnhancer } from '@/engine/llm-enhancer';
import type { CharacterCandidate } from '@/engine/types/analysis-suggestion';
import { SemanticAnalyzer } from '@/engine/semantic-analyzer';
import { createLogger } from '@/shared/logger';
import { writeVaultText } from '@/shared/file-system-port';
import { buildGuardedReport } from '@/shared/report-size-guard';
import { extractCandidateEvidence } from '@/shared/character-evidence';
import { admitVerdict, VERDICT_THRESHOLDS } from '@/shared/verdict-signals';
import { buildAliasMergePlan } from '@/shared/alias-merge';


const log = createLogger('CharacterDeconstructor');

/**
 * LLM 人名复核的保留阈值（AR77 缺陷 143 / 229）。
 *
 * ## 为什么是 0.05 而不是 0.35
 *
 * 0.35 的原始依据是「校验器会把非人名压到 0.2 以下」，但那是**假设**，
 * 不是实测。2026-12-12 用真实《莽荒纪》片段实测模型（deepseek-flash）输出：
 *
 * | 候选 | 真实类别 | 模型置信度 |
 * |---|---|---|
 * | 纪宁 / 纪一川 / 尉迟雪 / 翼蛇老妖 | 真角色 | 0.80 |
 * | 余薇 / 苏尤姬 / 白水泽 / 木子朔 / 孛子善 / 黑袍青年 | 真角色 | **0.10** |
 * | 毒鸠岭 / 白学宫 / 万象真 / 夏王朝 | 伪角色 | **0.01** |
 *
 * 模型并没有给出 0-1 的连续判断，而是三档：0.8（确定）/ 0.1（大概是人）/
 * 0.01（不是）。**分界线在 0.1 与 0.01 之间**，0.35 会把所有「大概是人」的
 * 真实配角一起判掉 —— 实测 20 个真名只留下 4 个。
 *
 * 0.08 落在 0.05 与 0.5 之间：伪角色的 0.05 被剔除，真配角的 0.5 被保留。
 *（初版设 0.05 会因  边界把伪角色一起放行，单测已锁死这一点。）
 * 若将来换模型导致分布变化，应重新实测再调，不要凭直觉设值。
 */
export const LLM_VERIFY_MIN_CONFIDENCE = 0.08;

/**
 * 别名归并的置信度阈值（AR77 缺陷 250）。
 *
 * 用于 `LLMEnhancer.verifyAliasPairs` 的结果过滤：`samePerson === true`
 * 且置信度达到此值才把短名并入长名。
 *
 * ## 为什么是 0.5 而不是更高
 *
 * 真实调用（deepseek-flash + 《莽荒纪》全文，8 对）实测：
 *
 * | 对 | samePerson | confidence |
 * |---|---|---|
 * | 金阳 / 金阳神君 | true | 0.95 |
 * | 徐符 / 徐符仙人 | true | 0.90 |
 * | 黎星 / 黎星宫主 | true | 0.85 |
 * | 陆吾 / 陆吾真神 | true | 0.80 |
 * | 侯五城 / 侯五城主 | true | **0.55** |
 * | 龙鲸 / 龙鲸妖王 | **false** | 0.70 |
 * | 白衣 / 白衣少年 | **false** | 0.85 |
 * | 金钟 / 金钟老祖 | **false** | 0.60 |
 *
 * 关键观察：**判定真假的分界线在 `samePerson` 布尔值上，不在置信度数值上**——
 * 「不同指代」组也给出 0.60–0.85 的高置信度（模型很确定它们不是同一人）。
 * 若阈值设 0.6，真实的同人对 `侯五城/侯五城主`(0.55) 会被漏掉；
 * 而 0.5 不会误并任何 `samePerson: false` 的对（布尔值已经排除）。
 *
 * 置信度只用于挡住「模型自己也不确定」的模糊判定（prompt 要求证据不足时给 0.3 以下）。
 */
export const ALIAS_MERGE_MIN_CONFIDENCE = VERDICT_THRESHOLDS.alias.legacyConfidence;

// 2027-01-02 复核：`ALIAS_MERGE_MIN_CONFIDENCE` 仅保留作旧测试/文档兼容查询，
// 生产准入已改走 `admitVerdict('alias', ...)`（见上文 alias 过滤），不再参与判决。

/**
 * 检测器 genreId → 知识库（WebnovelKnowledgeBase）genreId 映射（AR77 缺陷 354）。
 *
 * 两套 id 并存：`GenreDetector` 用 genre-presets 的 cultivation/fantasy/...
 * 知识库 GenreConfig 用 xuanhuan_xianxia/qihuan_xifang/...；同一个题材两种写法。
 * 拆解器 setGenreId 时按此表归一，使题材配置命中正确的人设标签/能力库。
 */
const GENRE_TO_KB_ID: Record<string, string> = {
    cultivation: 'xuanhuan_xianxia',
    fantasy: 'qihuan_xifang',
    wuxia: 'xuanhuan_xianxia',
    mystery_occult: 'xuanyi_tuili',
    scifi: 'kehuan_moshi',
    urban: 'dushi_modern',
    military: 'lishi_junshi',
    history: 'lishi_junshi',
    romance: 'gudai_yanqing',
    // 2027-01-01 审计 P1：检测器有 mystery 预设，知识库对应 xuanyi_tuili；
    // 旧映射缺此键 → 悬疑书 getGenre('mystery') 返回 undefined，仍用默认修仙配置。
    mystery: 'xuanyi_tuili',
};

/**
 * 角色弧线。
 */
export interface CharacterArc {
    initialState: {
        personality: string[];
        abilities: string[];
        goals: string[];
        description?: string;
    };
    growthNodes: Array<{
        position: number;
        event: string;
        changeType: string;
        trigger?: string;
    }>;
    transformationType: 'growth' | 'fall' | 'awakening' | 'darkening' | 'return' | 'stable';
    finalState: {
        personality: string[];
        abilities: string[];
        description?: string;
    };
    completeness: number;
}

/**
 * 角色重要度。
 */
export interface CharacterImportance {
    appearanceFrequency: number;
    dialogueRatio: number;
    plotDrivingScore: number;
    relationshipCentrality: number;
    perspectiveRatio: number;
    totalScore: number;
    tier: 'protagonist' | 'core_supporting' | 'important_supporting' | 'minor_supporting' | 'extra';
}

/**
 * 角色关系明细。
 */
export interface CharacterRelationDetail {
    fromId: string;
    toId: string;
    type: string;
    strength: number;
    history?: Array<{
        position: number;
        fromType: string;
        toType: string;
        event?: string;
    }>;
    keyEvents: string[];
}

/**
 * 关系网络统计。
 */
export interface RelationshipNetworkStats {
    protagonistCentrality: number;
    networkDensity: number;
    hubCharacters: string[];
    averageDegree: number;
}

/**
 * 角色时间线事件。
 */
export interface CharacterTimelineEvent {
    position: number;
    type: 'appearance' | 'growth' | 'relationship' | 'plot' | 'turning_point';
    title: string;
    description?: string;
}

/**
 * 角色卡。
 */
export interface Character {
    id: string;
    name: string;
    aliases: string[];
    role: 'protagonist' | 'deuteragonist' | 'antagonist' | 'supporting' | 'minor';
    gender?: 'male' | 'female' | 'unknown';
    appearance?: string;
    personality: string[];
    abilities: string[];
    background?: string;
    firstAppearance: number;
    lastAppearance: number;
    appearanceCount: number;
    mentionCount: number;
    growthStages: Array<{ position: number; description: string }>;
    relationships: Array<{
        targetId: string;
        targetName: string;
        type: string;
        description?: string;
    }>;
    characterArc?: CharacterArc;
    importance?: CharacterImportance;
    timeline?: CharacterTimelineEvent[];
    dialogueCount?: number;
    perspectiveCount?: number;
    keyEventCount?: number;
    /**
     * 已由 LLM 判为「不是该角色」的高频扩展复合词（AR77 缺陷 328）。
     *
     * 例：应龙的「应龙卫」（组织）、刑天的「刑天阵」（阵法）、翼蛇的「翼蛇湖」（地名）。
     * 计数 / 性别 / 关系重建遇到这些词内部的命中时跳过，避免复合词把角色出场次数
     * 和共现关系抬高（实测 应龙 507 次里 418 次是「应龙卫」）。不写入报告 frontmatter。
     */
    compoundExclusions?: string[];
}

/**
 * 角色关系。
 */
export interface CharacterRelation {
    fromId: string;
    toId: string;
    type: string;
    weight: number;
}

/**
 * 角色分析结果。
 */
export interface CharacterAnalysisResult {
    characters: Character[];
    mainCharacter?: Character;
    relations: CharacterRelation[];
    relationDetails?: CharacterRelationDetail[];
    networkStats?: RelationshipNetworkStats;
    networkCentrality?: CharacterNetworkResult;
    voiceFingerprint?: VoiceFingerprintResult;
    stats: {
        totalCharacters: number;
        mainCharacterCount: number;
        avgAppearancePerCharacter: number;
    };
}

/**
 * 角色网络中心度。
 */
export interface CharacterNetworkCentrality {
    characterName: string;
    degreeCentrality: number;
    closenessCentrality: number;
    betweennessCentrality: number;
    pagerank: number;
    role: 'protagonist' | 'major' | 'supporting' | 'minor';
}

/**
 * 角色网络分析结果。
 */
export interface CharacterNetworkResult {
    nodes: string[];
    edges: Array<{
        source: string;
        target: string;
        weight: number;
    }>;
    centrality: CharacterNetworkCentrality[];
    communities: Array<{
        id: number;
        members: string[];
    }>;
    networkDensity: number;
    avgPathLength: number;
    description: string;
}

/**
 * 口吻指纹。
 */
export interface VoiceFingerprint {
    characterName: string;
    dialogueCount: number;
    avgDialogueLength: number;
    vocabularyRichness: number;
    toneWords: string[];
    sentencePattern: {
        short: number;
        medium: number;
        long: number;
    };
    uniqueExpressions: string[];
    personalityMarkers: {
        formality: number;
        emotionality: number;
        directness: number;
    };
    fingerprint: string;
}

/**
 * 口吻指纹结果。
 */
export interface VoiceFingerprintResult {
    characters: VoiceFingerprint[];
    distinctness: number;
    description: string;
}

const DIALOGUE_VERBS = [
    '说', '道', '喊', '叫', '问', '答', '笑', '叹', '怒道', '冷笑',
    '低语', '喃喃', '轻声', '大声', '心想', '暗道', '暗想', '默念'
];

/** 视角提示词（紧跟在名字之后，AR77 缺陷 302） */
const PERSPECTIVE_MARKERS = ['心想', '暗道', '暗想', '默念', '心中', '觉得', '知道'];

/** 剧情关键词（AR77 缺陷 302：全文重算关键事件计数与 buildCharacters 共用同一份） */
const PLOT_EVENT_KEYWORDS = [
    '决定', '计划', '命令', '带领', '发起', '阻止', '成功', '失败',
    '杀死', '击败', '战胜', '拯救', '帮助', '背叛', '复仇', '突破',
    '获得', '失去', '发现', '揭开', '秘密', '真相', '阴谋', '危机',
];

/**
 * 性别称谓后缀（AR77 缺陷 303）。
 *
 * 这是**语言形态**（称谓词尾），不是人物名单：用于从原文句子中
 * 「名字后紧跟的称谓」和「名字本身的性别化词尾」获得性别线索，
 * 与代词归属一起作为统计证据，最终可被 LLM 复核修正。
 */
const FEMALE_GENDER_TITLES = [
    '姑娘', '小姐', '女子', '少女', '妇人', '女人', '妹妹', '师姐', '师妹',
    '妻子', '母亲', '女儿', '郡主', '仙子', '女仙', '女将', '巫女', '夫人',
    '公主', '娘娘', '姑姑', '婆婆', '姐姐',
];

/** 男性称谓后缀（AR77 缺陷 303） */
const MALE_GENDER_TITLES = [
    '先生', '公子', '少爷', '男子', '汉子', '男人', '小哥', '少年', '老者',
    '老头', '师兄', '师弟', '师父', '父亲', '儿子', '道人', '真人', '道君',
    '帝君', '至尊', '神君', '大哥', '老祖', '叔', '伯', '兄', '爷', '哥',
];

/** 代词排除前缀/后缀片段（「其他/他们/他乡/其她」等不是单独人称代词，AR77 缺陷 303） */
const PRONOUN_EXCLUDE_NEXT = '们人日乡处国族物方年时者';
const PRONOUN_EXCLUDE_PREV = '其';

/** 名字本身的性别词尾（语言形态，不是人名表；AR77 缺陷 303） */
const FEMALE_NAME_SUFFIX = /(女将|巫女|圣女|郡主|公主|夫人|娘娘|仙子|姑娘|婆婆|姑姑|姐姐|妹妹|婆|娘|姑|姐|妹|妃|嫂|姨|女)$/;
/** 男性名字/称谓词尾（缺省判据；AR77 缺陷 303） */
const MALE_NAME_SUFFIX = /(公子|少爷|男子|汉子|少年|老者|老头|道人|真人|道君|帝君|至尊|神君|师兄|师弟|大哥|师尊|判官|祖)$/;

const APPEARANCE_KEYWORDS = [
    '长得', '相貌', '面容', '身材', '容貌', '眉目', '眼神', '气质',
    '身着', '穿着', '打扮', '模样', '样子', '形容', '相貌堂堂',
    '英俊', '美丽', '漂亮', '帅气', '清秀', '魁梧', '瘦小', '高大'
];

const BACKGROUND_KEYWORDS = [
    '出身', '来自', '原本是', '曾经', '以前', '过去', '小时候', '少年时',
    '家境', '家世', '背景', '来历', '身份', '原是', '本是'
];

const GROWTH_KEYWORDS = [
    '突破', '晋升', '变强', '提升', '升级', '进阶', '顿悟', '觉醒',
    '蜕变', '成长', '进步', '超越', '打破', '踏入', '迈入'
];

const RELATION_KEYWORDS: { type: string; words: string[] }[] = [
    { type: '父亲', words: ['父亲', '爹', '爸爸', '家父', '父上'] },
    { type: '母亲', words: ['母亲', '娘', '妈妈', '家母', '母上'] },
    { type: '师父', words: ['师父', '师傅', '恩师', '老师', '先生'] },
    { type: '徒弟', words: ['徒弟', '徒儿', '弟子', '学生', '门生'] },
    { type: '师兄', words: ['师兄', '师姐', '师弟', '师妹'] },
    { type: '朋友', words: ['朋友', '好友', '知己', '兄弟', '姐妹', '挚友'] },
    { type: '敌人', words: ['敌人', '仇人', '仇家', '对手', '仇敌'] },
    { type: '恋人', words: ['喜欢', '爱', '心上人', '恋人', '情人', '意中人'] },
    { type: '亲人', words: ['亲人', '家人', '亲戚', '亲属', '血缘'] }
];

const COMMON_WORDS = new Set([
    '什么', '怎么', '为什么', '哪里', '这个', '那个', '这些', '那些',
    '自己', '他们', '我们', '你们', '大家', '别人', '有人', '没人',
    '时候', '地方', '东西', '事情', '问题', '办法', '主意', '心思',
    '知道', '明白', '理解', '清楚', '记得', '忘记', '发现', '觉得',
    '可以', '可能', '应该', '必须', '需要', '想要', '希望', '打算',
    '一个', '两个', '三个', '一些', '一点', '很多', '不少', '几乎',
    '然后', '可是', '但是', '所以', '因此', '因为', '如果', '虽然',
    '已经', '正在', '刚刚', '马上', '立刻', '突然', '渐渐', '慢慢',
    '没有', '不是', '就是', '只是', '还是', '还有', '也是', '才是',
    '真是', '更是', '便是', '于是', '因而',
    '而且', '并且', '或者', '要么', '不但', '不仅',
    '尽管', '即使', '就算', '只要', '只有', '无论', '不管',
    '今天', '明天', '昨天', '现在', '以前', '以后', '后来', '从前',
    '刚才', '顿时', '忽然', '缓缓',
    '这里', '那里', '这边', '那边', '里面', '外面', '上面', '下面',
    '中间', '旁边', '面前', '身后', '左右', '前后', '上下', '内外',
    '眼睛', '心里', '口中', '手里', '脚下', '头上', '脸上', '身上',
    '声音', '样子', '感觉', '想法', '意思', '态度', '表情', '语气',
    '力量', '气势', '气息', '光芒', '火焰', '寒气', '热气', '雾气',
    '时间', '空间', '世界', '天地', '乾坤', '阴阳', '五行', '八卦',
    '第一', '第二', '第三', '最后', '终于', '到底', '究竟', '毕竟',
    '各种', '各样', '一切', '所有', '全部', '整个', '完整',
    '不同', '相同', '一样', '一般', '普通', '特别', '非常', '十分',
    '更加', '越发', '比较', '相当', '最', '太', '更', '很',
    '过来', '过去', '起来', '下去', '上来', '下来', '出去', '进来',
    '看到', '听到', '闻到', '摸到', '感到', '想到', '说道', '喊道',
    '点头', '摇头', '微笑', '大笑', '冷笑', '苦笑', '叹息', '叹气',
    '紧张', '放松', '高兴', '难过', '愤怒', '害怕', '惊讶', '疑惑',
    '着急', '担心', '放心', '开心', '郁闷', '烦躁', '平静', '激动',
    '厉害', '强大', '弱小', '恐怖', '可怕', '惊人',
    '不错', '挺好', '还好', '糟糕', '倒霉', '幸运', '可惜',
    '当然', '显然', '果然', '居然', '竟然', '难道', '莫非', '大概',
    '差不多', '简直', '根本', '完全', '绝对', '肯定', '也许',
    '恐怕', '估计', '据说', '听说', '看来', '想来', '按理', '说起来',
    '不好意思', '没办法', '不知道', '不清楚', '不明白', '不理解',
    '不得不', '不能不', '不会', '不敢', '不愿', '不肯', '不要', '不用',
    '的', '了', '着', '过', '和', '与', '及', '或', '而', '且',
    '但', '却', '则', '虽', '然', '所', '为', '被', '把', '将',
    '从', '以', '对', '向', '到', '在', '于', '比', '因', '由',
    '让', '给', '使', '令', '之', '乎', '者', '也', '矣',
    '焉', '哉', '兮', '尔', '其', '此', '彼', '斯', '是', '乃',
    '即', '皆', '俱', '悉', '诸', '众', '凡', '何',
    '孰', '安', '谁', '哪', '啥', '怎', '奈', '岂', '奚',
    '胡', '曷', '罢了', '而已', '乃是', '却是',
    '都是', '总是', '不能', '能够', '足以',
    '得', '能', '会', '可', '该', '当', '须', '应', '需', '要',
    '个', '些', '等', '某', '各', '每', '另', '本', '该',
    '这么', '那么', '这样', '那样',
    '怎样', '如何', '为何', '何以', '因何',
    '一', '二', '三', '四', '五', '六', '七', '八', '九', '十',
    '百', '千', '万', '亿', '兆', '零', '半', '全', '整', '满',
    '左', '右', '里', '外', '中', '内',
    '东', '南', '西', '北', '东北', '西北', '东南', '西南',
    '春', '夏', '秋', '冬', '风', '霜', '雨', '雪', '雷', '电',
    '我', '他', '她', '它', '们', '不', '人', '都', '也', '很', '去',
    '你', '好', '不过', '已经', '还', '又', '再', '才', '只', '并',
    '等等', '耳', '汝', '吾', '余', '予',
    '往', '自', '自从', '对于', '关于', '为了', '由于',
    '接着', '首先', '其次', '再次',
    '一是', '二是', '三是', '一方面', '另一方面',
    '既', '然而', '假如', '倘若',
    '要是', '便', '哪怕', '总', '除非', '否则', '以及',
    '地', '吧', '吗', '呢', '啊',
    '呀', '哦', '哈', '嘿', '哼', '嗯', '唉', '喔', '咦', '嗨',
    '喂', '呵', '哇', '噻', '噢', '呃', '哟', '啧', '喏', '喵',
    '汪', '叽', '咔', '咚', '当', '砰', '哗', '轰', '嗡', '嘟',
    '嘀', '嗒', '咻', '唰', '嗖', '叮', '铃', '哐', '锵',
    '间', '旁', '来',
    '这般', '那般',
    '哪里', '哪儿', '几时', '多少', '几', '多', '少',
    '大', '小', '长', '短', '高', '低', '快', '慢', '新', '旧',
    '老', '少', '男', '女',
    '听见', '感到', '以为', '认为',
    '进去', '上去', '回去', '坐下',
    '站起', '打开', '关上', '放下', '拿起', '带上', '脱下', '穿起'
]);

const NAME_STOP_CHARS = new Set([
    '有', '么', '是', '的', '了', '吗', '呢', '啊', '吧', '啦',
    '这', '那', '哪', '什', '怎', '为', '何', '如', '若', '虽',
    '但', '而', '且', '或', '还', '也', '都', '就', '才', '又',
    '在', '于', '从', '向', '对', '给', '把', '被', '让', '使',
    '说', '道', '喊', '叫', '问', '答', '笑', '叹', '想', '暗道',
    '看', '听', '走', '跑', '飞', '打', '杀', '死', '伤', '败',
    '来', '去', '进', '出', '上', '下', '起', '落', '开', '关'
]);

const ENABLE_NGRAM_FREQ_FILTER = true;
const ENABLE_CONTEXT_FUNC_WORD_CHECK = true;
const ENABLE_VERB_PREFIX_SUFFIX_FILTER = true;

const NGRAM_FREQ_THRESHOLD = 0.01;
const NGRAM_FREQ_PENALTY = 3;

const CONTEXT_FUNC_WORD_FRONT = new Set([
    '的', '了', '在', '是', '有', '和', '与', '及', '等', '也',
    '都', '就', '才', '又', '还', '而', '但', '如', '若'
]);

const CONTEXT_FUNC_WORD_BACK = new Set([
    '的', '了', '着', '过', '地', '得', '是', '在', '有', '吗',
    '呢', '啊', '吧', '啦'
]);

const CONTEXT_FUNC_WORD_PENALTY = 2;

const VERB_PREFIX_CHARS = new Set([
    '看', '听', '说', '走', '跑', '想', '知', '明', '感', '觉',
    '吃', '喝', '睡', '醒', '做', '打', '杀', '死', '伤', '败',
    '来', '去', '进', '出', '上', '下', '起', '落', '开', '关',
    '读', '写', '画', '唱', '跳', '飞', '游', '爬', '站', '坐',
    '笑', '哭', '怒', '喜', '悲', '恐', '惊', '思', '念', '忘',
    '记', '懂', '会', '能', '可', '该', '当', '须', '应', '需'
]);

const VERB_SUFFIX_CHARS = new Set([
    '了', '着', '过', '得', '地', '的', '是', '在', '有', '没',
    '不', '也', '就', '都', '还', '又', '才', '只', '很', '最',
    '更', '太', '真', '挺', '好', '坏', '对', '错', '行', '完'
]);

const VERB_PREFIX_PENALTY = 2;
const VERB_SUFFIX_PENALTY = 1;

const TITLE_SUFFIXES = [
    '先生', '小姐', '公子', '姑娘', '少爷', '夫人', '老爷', '太太',
    '前辈', '晚辈', '师兄', '师弟', '师姐', '师妹', '师父', '徒儿',
    '长老', '掌门', '门主', '教主', '宫主', '城主', '国王', '皇帝',
    '太子', '公主', '王爷', '侯爷', '将军', '丞相', '尚书', '大人'
];

const NEGATIVE_RELATION_WORDS = [
    '敌人', '仇人', '仇敌', '仇家', '对手', '敌手', '大敌', '死敌',
    '杀', '灭', '斩', '诛', '除', '剿', '伐', '讨', '攻', '击',
    '仇恨', '怨恨', '痛恨', '憎恨', '仇视', '敌对', '对抗', '对立',
    '害死', '杀死', '斩杀', '诛杀', '灭杀', '消灭', '铲除', '除掉',
    '不共戴天', '血海深仇', '深仇大恨', '报仇雪恨', '复仇', '报仇'
];

const ALLY_RELATION_WORDS = [
    '兄弟', '结拜', '战友', '同伴', '同盟', '挚友', '袍泽', '同盟军',
    '生死之交', '并肩', '携手', '同盟关系'
];

const ABILITY_PATTERN_WORDS = new Set([
    '能力', '才能', '擅长', '精通', '掌握', '本事', '技能'
]);

const ABILITY_NOUN_PREFIXES = new Set([
    '军事', '领导', '战斗', '艺术', '商业', '医术', '占卜', '谋略', '指挥', '创造',
    '预知', '控制', '感知', '治愈', '隐匿', '炼金', '制药', '魔法', '剑术', '刀法',
    '枪法', '箭术', '厨艺', '音律', '书法', '绘画', '雕刻', '辩论', '演讲', '谈判',
    '管理', '组织', '设计', '发明', '编程', '破解', '追踪', '潜行', '伪装', '易容',
    '变身', '召唤', '契约', '封印', '献祭', '祈祷', '祝福', '诅咒', '催眠', '通灵',
    '读心', '瞬移', '飞行', '潜水', '鉴定', '复制', '掠夺', '吞噬'
]);

const TIME_ADVERB_CHARS = new Set([
    '晚', '天', '周', '月', '年', '日', '时', '后', '前',
    '才', '就', '也', '还', '又', '再', '常', '总', '每', '各', '某',
    '只', '仅', '刚', '已', '将', '正', '在', '便', '即'
]);

const SURNAMES = [
    '李', '王', '张', '刘', '陈', '杨', '赵', '黄', '周', '吴',
    '徐', '孙', '胡', '朱', '高', '林', '何', '郭', '马', '罗',
    '梁', '宋', '郑', '谢', '韩', '唐', '冯', '于', '董', '萧',
    '程', '曹', '袁', '邓', '许', '傅', '沈', '曾', '彭', '吕',
    '苏', '卢', '蒋', '蔡', '贾', '丁', '魏', '薛', '叶', '阎',
    '余', '潘', '杜', '戴', '夏', '钟', '汪', '田', '任', '姜',
    '范', '方', '石', '姚', '谭', '廖', '邹', '熊', '金', '陆',
    '郝', '孔', '白', '崔', '康', '毛', '邱', '秦', '江', '史',
    '顾', '侯', '邵', '孟', '龙', '万', '段', '漕', '钱', '汤',
    '尹', '黎', '易', '常', '武', '乔', '贺', '赖', '龚', '文',
    '欧阳', '司马', '上官', '端木', '独孤', '南宫', '东方', '皇甫',
    '尉迟', '公孙', '慕容', '轩辕', '令狐', '宇文', '司徒', '司空'
];

const TONE_WORDS = [
    '啊', '呢', '吧', '嘛', '呀', '哦', '哼', '呸', '切', '唉',
    '嗯', '嘿', '嗨', '喂', '哎呀', '哎哟', '哇', '哟', '嘎', '嗖',
    '噢', '嗷', '呜', '嘶', '呼', '呵', '嘁', '嗤', '咯', '哒'
];

const COLLOQUIAL_WORDS = [
    '咋', '啥', '俺', '咱', '恁', '你这', '你这人', '别', '嘛', '呗',
    '咋办', '咋整', '咋说', '啥子', '啥事', '啥意思', '咋样', '咋的',
    '搞啥', '搞什么', '弄啥', '瞎搞', '乱来', '胡说', '瞎说', '废话',
    '少废话', '别说了', '别说', '少说', '快点儿', '慢点', '等等',
    '过来', '过去', '起来', '下去', '你看', '你听', '我说', '他说的',
    '怎么搞的', '搞不懂', '搞明白', '搞清楚', '搞啥名堂', '咋回事'
];

const FORMAL_MARKERS = [
    '请', '劳烦', '敢问', '请问', '在下', '鄙人', '不才', '贱妾',
    '微臣', '老朽', '小可', '晚辈', '前辈', '阁下', '尊驾', '台端',
    '贵', '令', '宝', '高', '尊', '令尊', '令堂', '贵庚', '贵姓',
    '拜托', '承蒙', '赐教', '请教', '斧正', '雅正', '海涵', '包涵',
    '幸会', '久仰', '失敬', '冒昧', '唐突', '叨扰', '见谅', '恕罪'
];

const ALL_EMOTION_WORDS: string[] = (() => {
    const set = new Set<string>();
    for (const key of Object.keys(EMOTION_WORDS)) {
        for (const w of (EMOTION_WORDS as unknown as Record<string, string[]>)[key]) {
            set.add(w);
        }
    }
    return Array.from(set);
})();

/**
 * 拆解质量评分。
 */
export interface QualityScore {
    totalScore: number;
    characterCountScore: number;
    personalityQualityScore: number;
    abilityQualityScore: number;
    mainCharacterConfidence: number;
    roleDistributionScore: number;
}

/**
 * 角色拆解器：关系、弧线、网络与口吻。
 */
export class CharacterDeconstructor {
    private dialogueVerbSet: Set<string>;
    private appearanceKeywordSet: Set<string>;
    private backgroundKeywordSet: Set<string>;
    private growthKeywordSet: Set<string>;
    private toneWordSet: Set<string>;
    private colloquialWordSet: Set<string>;
    private formalMarkerSet: Set<string>;
    private emotionWordSet: Set<string>;
    private vectorEnhancer?: VectorEnhancer;
    private knowledgeBase: WebnovelKnowledgeBase;
    private genreId: string;
    private genreConfig: GenreConfig;
    private adaptiveGenreConfig: AdaptiveGenreConfig;
    private readonly vectorThreshold = 0.35;
    private llmEnhancer?: LLMEnhancer;

    constructor(vectorEnhancer?: VectorEnhancer, genreId?: string, adaptiveGenreConfig?: AdaptiveGenreConfig) {
        this.dialogueVerbSet = new Set(DIALOGUE_VERBS);
        this.appearanceKeywordSet = new Set(APPEARANCE_KEYWORDS);
        this.backgroundKeywordSet = new Set(BACKGROUND_KEYWORDS);
        this.growthKeywordSet = new Set(GROWTH_KEYWORDS);
        this.toneWordSet = new Set(TONE_WORDS);
        this.colloquialWordSet = new Set(COLLOQUIAL_WORDS);
        this.formalMarkerSet = new Set(FORMAL_MARKERS);
        this.emotionWordSet = new Set(ALL_EMOTION_WORDS);
        this.vectorEnhancer = vectorEnhancer;
        this.knowledgeBase = new WebnovelKnowledgeBase();
        this.genreId = genreId || 'xuanhuan_xianxia';
        this.genreConfig = this.knowledgeBase.getGenre(this.genreId) || this.knowledgeBase.getDefaultGenre();
        // 题材自适应配置：优先使用传入的，未传入时从注册表获取 generic 兜底
        this.adaptiveGenreConfig = adaptiveGenreConfig ?? this.loadDefaultAdaptiveConfig();
    }

    /**
     * 注入 LLM 增强器。注入后 analyze 方法末尾会调用 LLM 做语义提炼。
     * 不注入时 analyze 行为完全不变（纯统计）。
     * @param llmEnhancer - LLM 增强器
     */
    setLLMEnhancer(llmEnhancer?: LLMEnhancer): void {
        this.llmEnhancer = llmEnhancer;
    }

    /**
     * 设置当前拆解书籍的题材 id（AR77 缺陷 354）。
     *
     * 旧实现 `genreId` 永远是构造默认 `xuanhuan_xianxia`，性格标签/能力类型/
     * 背景类型全按修仙配置过滤——西幻/都市书的人设标签被滤成空。
     * 拆解调度器识别题材后调用本方法（检测器 genreId 也可，经这里映射到知识库 id）。
     *
     * @param genreId - 题材 id（检测器或知识库 id 均可）
     */
    setGenreId(genreId: string): void {
        if (!genreId) return;
        this.genreId = genreId;
        // 检测器 id → 知识库 id 映射（同名题材：cultivation 已是知识库风格 id 时直接用）
        const kbId = GENRE_TO_KB_ID[genreId] ?? genreId;
        const cfg = this.knowledgeBase.getGenre(kbId);
        if (cfg) {
            this.genreConfig = cfg;
        } else {
            // 2027-01-01 审计 P1：查不到配置时旧实现保留上一次的 genreConfig（默认修仙配置）
            // → 未知/新题材仍按修仙标签/能力表过滤。显式回退默认题材。
            const dflt = this.knowledgeBase.getDefaultGenre();
            if (dflt) this.genreConfig = dflt;
            log.warn(`[CharacterDeconstructor] 未找到题材配置 ${genreId}（kb=${kbId}），回退默认题材`);
        }
        // 2027-01-01 审计 P1：性格/能力通道读的是 adaptiveGenreConfig（旧 setGenreId 从不更新它），
        // 所以西幻/都市书的 behaviorTraits / abilityKeywords 仍是 generic 兜底。
        try {
            const adaptive = GenreConfigRegistry.getInstance().getGenreConfig(genreId);
            if (adaptive) this.adaptiveGenreConfig = adaptive;
        } catch (e) {
            log.debug('[CharacterDeconstructor] adaptiveGenreConfig 注入失败（保留原值）:', e);
        }
    }

    /**
     * 当前题材 id。
     *
     * @returns 当前题材 id（设置前为构造默认值）
     */
    getGenreId(): string {
        return this.genreId;
    }

    private loadDefaultAdaptiveConfig(): AdaptiveGenreConfig {
        try {
            return GenreConfigRegistry.getInstance().getGenreConfig('generic');
        } catch {
            // 注册表未初始化时返回最小兜底配置，避免构造失败
            return {
                genreId: 'generic',
                displayName: '通用',
                behaviorTraits: [
                    { word: '大笑', trait: '开朗' },
                    { word: '怒', trait: '易怒' },
                    { word: '沉思', trait: '理性' },
                    { word: '微笑', trait: '温和' }
                ],
                abilityKeywords: [],
                techniqueKeywords: [],
                foreshadowTypes: [],
                conflictKeywords: [],
                showSignalWords: [],
                styleKeywords: [],
                detectorSignals: []
            };
        }
    }

    /**
     * 分析。
     * @param text - 文本内容
     * @param signal - 中止信号（可选）
      * @returns CharacterAnalysisResult 实例
     */
    async analyze(text: string, signal?: AbortSignal): Promise<CharacterAnalysisResult> {
        if (!text || text.length === 0) {
            return this.getEmptyResult();
        }

        // AR77 缺陷 314：txt 书稿的整行「章节目录 第X章 …」是目录元数据，不是正文。
        // 等长空白化保留字符偏移（不影响 totalLength / indexOf 坐标），
        // 但让下面所有句级统计（人物候选/关系/弧线/时间线）不再把标题当叙事句。
        text = blankChapterTitleLines(text);
        const totalLength = text.length;
        const paragraphs = this.splitParagraphs(text);

        const nameCandidates = this.extractNameCandidates(text);
        // AR77 缺陷 177：姓氏正则（SURNAMES 百家姓）对音译名完全失效——
        // 实测西幻语料的 17 个「角色」里 16 个是切片（丁低声/石戒指/张卷轴），
        // 而真实角色艾琳/瓦伦丁/约里克一个都没识别出来。
        // 补漏：用高频串挖掘（缺陷 176 的能力）捞出姓氏表覆盖不到的候选。
        await this.appendMinedNameCandidates(text, paragraphs, nameCandidates);
        // AR77 缺陷 238：兜底归并。两条路径各自归并后仍可能漏（mined 路径在
        // llmEnhancer 缺失时直接 return，不会走到它自己的归并），这里统一再来一次。
        CharacterDeconstructor.mergeCharacterFragmentsInListStatic(text, nameCandidates);
        const characterMentions = this.countCharacterMentions(text, nameCandidates);
        await yieldToUI();

        let characters = this.buildCharacters(text, paragraphs, characterMentions, totalLength);
        characters = this.mergeDuplicateCharacters(characters, text);

        // AR77 缺陷 143：用 LLM 复核人名，剔除「周围 / 随即 / 任何一」这类伪人名。
        //
        // ## 为什么必须在主角判定之前
        //
        // 真实数据（《莽荒纪》366 万字）统计出 22 个「人物」，其中 9 个是垃圾：
        //   - 副词/方位词：周围(28次)、随即(22)、任何一(6)
        //   - 地点：武场(14)、高空中(13)
        //   - 普通名词：石头(11)、文字(6)、毛野兽(5)
        // 旧实现只用「姓氏正则 + 打分 + 噪声词表」，无法可靠区分——「周」「任」都是真姓，
        // 「围」「即」却不是名字；纯统计没有办法知道这一点。
        //
        // 这批垃圾会污染下游全部统计（关系网、角色弧线、出场分布），
        // 更会被转成向量、在写作时被当实体检索到。所以必须在**建完名单、判主角之前**过滤。
        //
        // 失败时保留统计结果（拆解不能因为校验调用失败而整个崩掉）。
        if (this.llmEnhancer && characters.length > 0) {
            try {
                // AR77 缺陷 229：按出场次数降序，只把 Top-N 送 LLM 校验。
                //
                // ## 为什么必须限制数量
                //
                // `verifyCharactersWithLLM` 内部按 `VERIFY_BATCH_SIZE = 20` 串行分批。
                // 真实《莽荒纪》（366 万字）产出 **922 个角色** → 47 次串行 LLM 调用。
                // 实测单批约 1.1 秒，全量校验约 **17 分钟** —— 用户看到的是「拆解卡死」。
                //
                // ## 为什么 Top-N 就够
                //
                // 伪角色集中在**高频**候选（周围 11.55%、白学宫 5.3%、万象真 5.35%、
                // 夏王朝 3.84% —— 全部排在前 10）。低频候选（出场 5-9 次）即便漏掉，
                // 对关系网/弧线/检索的影响也可忽略。
                //
                // 取 Top 120 → 6 次调用 ≈ 7 秒，覆盖绝大多数出场次数。
                const MAX_LLM_VERIFY = 120;
                // AR77 缺陷 246：Top-N 不能只按出场次数选。
                //
                // 实测：孟俊连(4 次)、孟忻则(3)、孔秀连(7) 这类拼接碎片
                // 出场次数极低，永远排在 120 名之外、**从不被送审**。
                // 它们的共同特征是「名字 + 单字/双字副词」（孟俊连 = 孟俊 + 连），
                // 也就是候选表里存在它的更短前缀。
                //
                // 改法：给「有更短前缀候选」的名字加可疑度权重，优先送审。
                // 注意：单靠这条不足以剔除它们——缺陷 247 才是主因
                //（批次切分让碎片失去与真名的对照，模型单独看会判 0.77）。
                // 本条只保证它们不因低频被排除在送审窗口之外。
                const candidateNames = new Set(characters.map(c => c.name));
                const suspectScore = (name: string): number => {
                    let score = 0;
                    for (let cut = 1; cut <= 2; cut += 1) {
                        const parent = name.slice(0, -cut);
                        if (parent.length >= 2 && candidateNames.has(parent)) { score += 1000; break; }
                    }
                    return score;
                };
                const ranked = characters
                    .slice()
                    .sort((a, b) => {
                        const sa = suspectScore(a.name) + (a.appearanceCount ?? 0);
                        const sb = suspectScore(b.name) + (b.appearanceCount ?? 0);
                        return sb - sa;
                    });
                const toVerify = ranked.slice(0, MAX_LLM_VERIFY);
                const restCount = characters.length - toVerify.length;

                const candidates: CharacterCandidate[] = toVerify.map((c, idx) => ({
                    name: c.name,
                    aliases: [],
                    confidence: Math.min(1, (c.appearanceCount ?? 0) / 100),
                    source: 'rule' as const,
                    evidence: [],
                    mentionCount: c.appearanceCount ?? 0,
                    // 用序号近似出现位置，校验器只关心「是不是人名」，不依赖精确偏移
                    firstAppearance: idx / Math.max(1, toVerify.length),
                    lastAppearance: idx / Math.max(1, toVerify.length),
                }));
                // AR77 缺陷 230：必须传**全文**，不能传 `slice(0, 12000)`。
                //
                // 旧实现传前 12,000 字（366 万字的 0.33%），而「余薇」首次出现在
                // 18.4%、「苏尤姬」在 79.1% —— 这些真角色在样本里一次都没出现，
                // 模型只能靠名字形态猜，还会引入外部知识。
                //
                // verifyCharactersWithLLM 现在为每个候选从传入文本里**均匀抽取 3 处**
                // 真实句子作为证据（见 shared/character-evidence），prompt 大小与文本
                // 总长无关（只与候选数相关），所以传全文不会撑爆 prompt。
                const verified = await this.llmEnhancer.verifyCharactersWithLLM(candidates, text);
                const keep = new Set(
                    verified
                        .filter(v => (v.confidence ?? 0) >= LLM_VERIFY_MIN_CONFIDENCE)
                        .map(v => v.name),
                );
                if (keep.size > 0) {
                    const verifiedNames = new Set(toVerify.map(c => c.name));
                    const dropped = toVerify.filter(c => !keep.has(c.name)).map(c => c.name);
                    // 只剔除「被送审且被判掉」的；未送审的长尾保留（统计门槛已过滤过一轮）
                    characters = characters.filter(
                        c => !verifiedNames.has(c.name) || keep.has(c.name),
                    );
                    log.info(
                        `[CharacterDeconstructor] LLM 复核 ${toVerify.length} 个高频候选`
                        + `（另有 ${restCount} 个低频候选未送审），剔除 ${dropped.length} 个伪人名`
                        + `${dropped.length > 0 ? ': ' + dropped.slice(0, 8).join('、') : ''}`,
                    );
                }
            } catch (e) {
                log.warn('[CharacterDeconstructor] LLM 人名复核失败，保留统计结果:', e);
            }
            await yieldToUI();
        }

        // AR77 缺陷 250：人名校验只判「是不是角色」，不判「是不是同一个人」。
        // 金阳(73)/金阳神君(56)、黎星(179)/黎星宫主(142) 两边都通过校验，
        // 于是同一角色占两条，各有独立出场次数与关系网。
        // 次数比判据分不开（同人组 0.55–0.79 与不同指代组 0.22–0.23 重叠），交给 LLM。
        if (this.llmEnhancer && characters.length > 1) {
            try {
                const names = characters.map(c => c.name);
                const aliasResults = await this.llmEnhancer.verifyAliasPairs(names, text);
                // AR77 缺陷 326：道号/绰号/尊称等无语义字面重合的别名（北冥=纪宁、
                // 火仙子=苏尤姬、白叔=白水泽）补一次标记词句子判定。
                let semanticResults: Array<{ shortName: string; longName: string; samePerson: boolean; confidence: number }> = [];
                if (typeof this.llmEnhancer.verifySemanticAliasPairs === 'function') {
                    try {
                        semanticResults = await this.llmEnhancer.verifySemanticAliasPairs(names, text);
                    } catch (e) {
                        log.warn('[CharacterDeconstructor] 语义别名判定失败，跳过:', e);
                    }
                }
                const allAliasResults = [...aliasResults, ...semanticResults];
                // 2027-01-02 多信号准入（不再单靠 confidence 阈值）：
                // LLM 置信度 × 0.6 + 证据强度（频次对数 × 0.5 + 证据句数/3 × 0.5）× 0.25
                // + 一致性 × 0.15；硬下限 0.35、综合门槛 0.5（VERDICT_THRESHOLDS.alias）。
                const appearanceForAlias = new Map<string, number>(
                    characters.map(c => [c.name, Number(c.appearanceCount ?? 0) || 0]),
                );
                const merges = allAliasResults.filter(r => {
                    if (r.samePerson === true) { /* proceed */ } else return false;
                    const mentions = Math.max(
                        appearanceForAlias.get(r.shortName ?? '') ?? 0,
                        appearanceForAlias.get(r.longName ?? '') ?? 0,
                    );
                    return admitVerdict('alias', {
                        confidence: r.confidence ?? 0,
                        mentions,
                        snippets: 3,
                    }).admitted;
                });
                if (merges.length > 0) {
                    // AR77 缺陷 257：主名按出现次数选，不按字面长度。
                    // 「纪宁」(43,929) 是他的形态「金衣纪宁」(几十) 的真正主名，
                    // 旧实现一律短名并入长名，导致主角从报告里消失。
                    //
                    // AR77 缺陷 336：出现次数是「最长匹配」的结果——短名的计数里
                    // 被长名吞掉的部分会让短名虚高（「易波」521 次里 477 次是
                    // 易波帝君/易波界/易波城；「绯雪」595 次里 556 次是绯雪城主/城）。
                    // 主名选择必须用**独立出现次数**（不被同组任何更长名字覆盖的命中）：
                    //   - 易波 独立 44 次 < 易波帝君 178 → 主名 易波帝君
                    //   - 纪宁 独立 43,704 次 ≫ 金衣纪宁 51 → 主名 纪宁
                    //   - 绯雪 独立 39 次 < 绯雪城主 471 → 主名 绯雪城主
                    //
                    // AR77 缺陷 341：336 的「最长匹配主正则」只含**合并组内的名字**，
                    // 组外更长的复合词（赤明九天图 / 赤明界域 / 易波界 / 芒涯国）仍被
                    // 算作短名的独立出现 → 赤明 389 > 赤明道祖 383、易波 343 > 易波帝君 178
                    // 错选短名为主名（与 336 注释自己的「易波 独立 44」矛盾）。
                    // 改用 extractCandidateEvidence 的 independentOccurrences（按 1–2 字
                    // 扩展词的覆盖剔除复合词内部命中，实测 赤明 60 vs 344、易波 75 vs 178）。
                    const appearanceOf = new Map(characters.map(c => [c.name, c.appearanceCount ?? 0]));
                    const aliasNames = Array.from(new Set(merges.flatMap(m => [m.shortName, m.longName])))
                        .filter(n => n && n.length >= 2);
                    const standaloneCount = new Map<string, number>();
                    if (aliasNames.length > 0) {
                        try {
                            const evs = extractCandidateEvidence(text, aliasNames, {
                                maxSnippets: 1,
                                maxSnippetChars: 40,
                            });
                            for (const ev of evs) {
                                standaloneCount.set(ev.name, ev.independentOccurrences ?? ev.totalOccurrences);
                            }
                        } catch (e) {
                            log.warn('[CharacterDeconstructor] 独立出现次数统计失败，回退总次数:', e);
                        }
                    }
                    // AR77 缺陷 345：主名选择 + aliasToMain + resolve 抽到共享的
                    // buildAliasMergePlan（与分段路径同口径），并加「链式归并安全闸」：
                    // loser 的 winner 若又被并入更远的主名（A→B→C），直接复核 A ↔ C；
                    // 不通过就 drop，不让传递性把一次误判放大成主角别名污染。
                    const plan = buildAliasMergePlan(merges, standaloneCount, appearanceOf);
                    const chainedSuspects = plan.findChained();
                    if (chainedSuspects.length > 0) {
                        if (typeof this.llmEnhancer?.verifyChainedAliasPairs === 'function') {
                            try {
                                const confirmed = await this.llmEnhancer.verifyChainedAliasPairs(
                                    names,
                                    chainedSuspects.map(s => ({ name: s.name, root: s.root })),
                                    text,
                                );
                                for (const s of chainedSuspects) {
                                    const key = [s.name, s.root].sort().join('|');
                                    if (!confirmed.has(key)) {
                                        plan.drop(s.name);
                                        log.warn(
                                            `[CharacterDeconstructor] 链式归并复核否决：${s.name}↛${s.root}`
                                            + `（经 ${s.via}），保留为独立角色`,
                                        );
                                    }
                                }
                            } catch (e) {
                                log.warn('[CharacterDeconstructor] 链式归并复核失败，保留链式归并:', e);
                            }
                        }
                    }
                    const aliasToMain = plan.aliasToMain;
                    const resolve = (name: string): string => plan.resolve(name);
                    const byName = new Map(characters.map(c => [c.name, c]));
                    const merged: Character[] = [];
                    for (const c of characters) {
                        const target = aliasToMain.get(c.name);
                        // 被判为别名的丢弃（它的次数累加到主名）；主名与无关角色保留
                        if (target && byName.has(resolve(target))) {
                            const dst = byName.get(resolve(target))!;
                            dst.appearanceCount = (dst.appearanceCount ?? 0) + (c.appearanceCount ?? 0);
                            dst.dialogueCount = (dst.dialogueCount ?? 0) + (c.dialogueCount ?? 0);
                            dst.aliases = Array.from(new Set([...(dst.aliases ?? []), c.name]));
                            continue;
                        }
                        merged.push(c);
                    }
                    if (merged.length < characters.length) {
                        log.info(
                            `[CharacterDeconstructor] 别名归并：${characters.length} → ${merged.length}`
                            + `（${merges.slice(0, 6).map(m => `${m.shortName}↔${m.longName}`).join('、')}）`,
                        );
                        characters = merged;
                    }
                }
            } catch (e) {
                log.warn('[CharacterDeconstructor] 别名对判定失败，保留未归并结果:', e);
            }
            await yieldToUI();
        }

        // AR77 缺陷 328：单块路径同样做复合词归类（与分段路径 verifyCombinedCharacters 同口径），
        // 归类后按排除表重数一遍出场/对话/视角计数。
        if (this.llmEnhancer && characters.length > 0) {
            const applied = await this.refineCompoundWordsWithLLM(text, characters, this.llmEnhancer);
            if (applied > 0) {
                this.recountCharacterCountsFromFullText(text, characters);
            }
            await yieldToUI();
        }

        const mainCharacter = this.determineMainCharacter(characters, text);
        // 强制主角 role 为 'protagonist'，并基于负面关系判定 antagonist
        if (mainCharacter) {
            const mainIdx = characters.findIndex(c => c.id === mainCharacter.id);
            if (mainIdx !== -1) {
                characters[mainIdx].role = 'protagonist';
            }
            // 对其他角色：降级错误的 protagonist，并判定 antagonist
            for (let i = 0; i < characters.length; i++) {
                if (i === mainIdx) continue;
                const char = characters[i];
                // 降级被错误设为 protagonist 的角色（buildCharacters 中 charIndex===0 可能不是真正主角）
                if (char.role === 'protagonist') {
                    char.role = 'deuteragonist';
                }
                // 判定 antagonist（盟友前置检查 + 提高阈值）
                const isAntagonist = this.hasNegativeRelationWithMain(text, char.name, mainCharacter.name);
                if (isAntagonist) {
                    char.role = 'antagonist';
                }
            }
        }
        await yieldToUI();

        const relations = await this.analyzeRelations(text, characters, totalLength);

        this.analyzeCharacterArcs(text, characters, totalLength);
        await yieldToUI();
        this.analyzeCharacterImportance(text, characters, relations, totalLength);
        await yieldToUI();
        this.buildCharacterTimelines(text, characters, totalLength);
        await yieldToUI();
        const relationDetails = this.analyzeRelationDetails(text, characters, totalLength);
        const networkStats = this.calculateNetworkStats(characters, relations);

        const networkCentrality = await this.analyzeNetworkCentrality(text, paragraphs, characters);
        await yieldToUI();
        const voiceFingerprint = await this.analyzeVoiceFingerprint(text, characters);
        await yieldToUI();

        const stats = this.calculateStats(characters);

        const result: CharacterAnalysisResult = {
            characters,
            mainCharacter,
            relations,
            relationDetails,
            networkStats,
            networkCentrality,
            voiceFingerprint,
            stats
        };

        // 可选 LLM 增强：仅在注入了 llmEnhancer 时调用，失败时优雅降级
        if (this.llmEnhancer) {
            try {
                let enriched = await this.enhanceCharacterPersonalityWithLLM(text, paragraphs, result, signal);
                // 2027-01-01 审计 P2：单块/非分块 analyze 此前只做复合词归类，不做
                // 关系类型/性格/性别 LLM 复核（这三步只在分段 verifyCombinedCharacters 调），
                // 同一本书短文本与长文本的判定口径不一致。这里按分段路径同一顺序补齐。
                if (Array.isArray(enriched.relations) && enriched.relations.length > 0) {
                    try {
                        enriched = await this.refineRelationTypesWithLLM(text, enriched, this.llmEnhancer);
                    } catch (e) {
                        log.warn('[CharacterDeconstructor] 单块关系类型复核失败，保留原结果:', e);
                    }
                }
                if (Array.isArray(enriched.characters) && enriched.characters.length > 0) {
                    try {
                        enriched = await this.refinePersonalitiesWithLLM(text, enriched, this.llmEnhancer);
                    } catch (e) {
                        log.warn('[CharacterDeconstructor] 单块性格复核失败，保留原结果:', e);
                    }
                    try {
                        enriched = await this.refineGendersWithLLM(text, enriched, this.llmEnhancer);
                    } catch (e) {
                        log.warn('[CharacterDeconstructor] 单块性别复核失败，保留原结果:', e);
                    }
                }
                return enriched;
            } catch (e) {
                log.warn('[CharacterDeconstructor] LLM 增强失败，使用纯统计结果', e);
                return result;
            }
        }

        return result;
    }

    /**
     * analyzeWithVector 方法。
     * @param text - 文本内容
     * @param signal - 中止信号（可选）
      * @returns CharacterAnalysisResult 实例
     */
    async analyzeWithVector(text: string, signal?: AbortSignal): Promise<CharacterAnalysisResult> {
        const baseResult = await this.analyze(text, signal);
        await yieldToUI();
        return await this.enhanceWithVector(baseResult, text);
    }

    /**
     * 仅做向量增强（AR77 缺陷 156）。
     *
     * 接收**已有的统计结果**，不重跑统计。分块路径据此把「逐块纯统计」
     * 交给 Worker，combine 之后再用本方法做一次向量增强。
     *
     * @param baseResult - 已完成的纯统计结果
     * @param text - 原文（向量语义分析需要上下文）
     * @returns 增强后的结果；向量不可用时原样返回
     */
    async enhanceWithVector(baseResult: CharacterAnalysisResult, text: string): Promise<CharacterAnalysisResult> {
        if (!this.vectorEnhancer || !text || text.length === 0 || baseResult.characters.length === 0) {
            return baseResult;
        }

        try {
            const available = await this.vectorEnhancer.isAvailable();
            if (!available) {
                log.warn('[CharacterDeconstructor] 向量模型不可用，返回纯关键词结果');
                return baseResult;
            }
        } catch (e) {
            log.warn('[CharacterDeconstructor] 向量增强不可用，降级为纯统计', e);
            return baseResult;
        }

        let enhancedResult = { ...baseResult };

        try {
            await yieldToUI();
            enhancedResult = await this.enhanceCharacterRelations(text, enhancedResult);
        } catch (e) {
            log.warn('[CharacterDeconstructor] 人物关系向量增强失败', e);
        }

        try {
            await yieldToUI();
            enhancedResult = await this.enhanceCharacterFeatures(text, enhancedResult);
        } catch (e) {
            log.warn('[CharacterDeconstructor] 人物特征向量增强失败', e);
        }

        try {
            await yieldToUI();
            enhancedResult = await this.enhanceGrowthStages(text, enhancedResult);
        } catch (e) {
            log.warn('[CharacterDeconstructor] 成长阶段向量增强失败', e);
        }

        try {
            await yieldToUI();
            enhancedResult = await this.enhanceCharacterRoles(text, enhancedResult);
        } catch (e) {
            log.warn('[CharacterDeconstructor] 角色分类向量增强失败', e);
        }

        return enhancedResult;
    }

    /**
     * saveToMarkdown 方法。
     * @param app - Obsidian 应用实例
     * @param bookName - 书名
     * @param baseDir - 参数值
     */
    async saveToMarkdown(
        app: { vault: { adapter: { exists: (p: string) => Promise<boolean>; mkdir: (p: string) => Promise<void>; write: (p: string, d: string) => Promise<void> } } },
        bookName: string,
        baseDir?: string
    ): Promise<void> {
        const filePath = kbBookCharacterExtractionFile(bookName, baseDir);
        const result = await this.analyze('');

        const frontmatter = this.buildFrontmatter(result);
        const body = this.buildMarkdownBody(result, bookName);
        // AR77 缺陷 235：frontmatter 走体积保护（超 128KB 时截断超大数组）。
        // 旧实现把全量数据序列化进 frontmatter，实测单文件最大 3.7MB。
        const content = buildGuardedReport(JSON.parse(frontmatter), body);

        // 用户可见分析报告：必须走 vault 索引写入，adapter.write 不触发 metadataCache。
        await writeVaultText(app as unknown as import('obsidian').App, filePath, content);
    }

    /**
     * saveAnalysisToMarkdown 方法。
     * @param app - Obsidian 应用实例
     * @param bookName - 书名
     * @param result - 结果
     * @param baseDir - 参数值
     */
    async saveAnalysisToMarkdown(
        app: { vault: { adapter: { exists: (p: string) => Promise<boolean>; mkdir: (p: string) => Promise<void>; write: (p: string, d: string) => Promise<void> } } },
        bookName: string,
        result: CharacterAnalysisResult,
        baseDir?: string
    ): Promise<void> {
        const filePath = kbBookCharacterExtractionFile(bookName, baseDir);

        const frontmatter = this.buildFrontmatter(result);
        const body = this.buildMarkdownBody(result, bookName);
        // AR77 缺陷 235：frontmatter 走体积保护（超 128KB 时截断超大数组）。
        // 旧实现把全量数据序列化进 frontmatter，实测单文件最大 3.7MB。
        const content = buildGuardedReport(JSON.parse(frontmatter), body);

        // 用户可见分析报告：必须走 vault 索引写入，adapter.write 不触发 metadataCache。
        await writeVaultText(app as unknown as import('obsidian').App, filePath, content);
    }

    private getEmptyResult(): CharacterAnalysisResult {
        return {
            characters: [],
            mainCharacter: undefined,
            relations: [],
            stats: {
                totalCharacters: 0,
                mainCharacterCount: 0,
                avgAppearancePerCharacter: 0
            }
        };
    }

    private splitParagraphs(text: string): string[] {
        // AR77 缺陷 224：跳过纯章节标题段（「章节目录 第八章 …」），
        // 否则标题会被当正文送进本维度的统计与 LLM 判定。
        return splitParagraphsWithoutTitles(text);
    }


    private isPlausibleName(name: string): boolean {
        // AR77 缺陷 348：西式译名「名.姓」（克莱恩.莫雷蒂）长度可达 8–9（含分隔符），
        // 纯中文名的长度上限仍是 4。先识别是否为西式名，再分别卡长度。
        const isWesternName = /^[\u4e00-\u9fa5]{2,4}[.·．•][\u4e00-\u9fa5]{2,4}$/u.test(name);
        if (isWesternName ? name.length > 10 : (name.length < 2 || name.length > 4)) return false;
        if (COMMON_WORDS.has(name)) return false;

        // AR77 缺陷 258：人名必须**全部是汉字**。
        //
        // 真实数据（《莽荒纪》纪宁的别名列表）：
        //   想走？、什么?、不对。、呼。、白衣纪宁、金衣纪宁、魔神纪宁
        //
        // 前四个是对白片段——`dialoguePattern` 的 `[\u4e00-\u9fa5]{2,4}` 本身
        // 只抓汉字，但姓氏正则 `surname + [\u4e00-\u9fa5]{1,2}` 与后续归并
        // 路径都可能带出含标点的串。原实现只检查最后一个字是不是停用词，
        // 而 `？` `?` `。` 都不在 NAME_STOP_CHARS 里，于是全部放行。
        //
        // 人名不可能含标点，这条判据零误杀（复姓/少数民族名/音译名都是汉字）。
        // AR77 缺陷 348：西式译名的「名.姓」分隔符（克莱恩.莫雷蒂）是西方人名的标准写法，
        // 旧判据把含 `.` `·` `．` `•` 的都拒了 → 长译者名永远进不了候选。
        // 现在只接受「汉字段 + 1 个分隔符 + 汉字段」的严格形态（两段各 2–4 字），
        // 其它标点（句号/问号/逗号/引号等）仍一律拒绝。
        const westMatch = /^([\u4e00-\u9fa5]{2,4})[.·．•]([\u4e00-\u9fa5]{2,4})$/u.exec(name);
        if (!westMatch) {
            for (const ch of name) {
                if (!isChineseChar(ch)) return false;
            }
        }

        const lastChar = name[name.length - 1];
        if (NAME_STOP_CHARS.has(lastChar)) return false;

        // 虚词/代词开头的组合几乎不可能是人名（「他不知」「在省着气」）。
        // 噪声词表只挡整词，挡不住这种「虚词 + 实词」拼出来的碎片（缺陷 95）。
        if (/^[他她它我你您这那其许但而就也还都却并不没未很太更最又再才只在]/u.test(name)) return false;

        // 结构助词/体标记出现在词中：是短语片段而非姓名（「哑着嗓子」「跑得很快」「笑了笑」）。
        // 复姓/少数民族名不会含这些字，误杀风险可忽略。
        if (/[着了的得地]/u.test(name)) return false;

        if (name.length === 2) {
            const firstChar = name[0];
            if (NAME_STOP_CHARS.has(firstChar)) return false;
        }

        let verbCount = 0;
        for (const char of name) {
            if (NAME_STOP_CHARS.has(char)) {
                verbCount++;
            }
        }
        if (verbCount >= name.length / 2) return false;

        return true;
    }

    private calculateParagraphStartWeight(text: string, name: string): number {
        const paragraphs = text.split(/\r?\n\r?\n/);
        let startCount = 0;
        for (const p of paragraphs) {
            const trimmed = p.trim();
            if (trimmed.startsWith(name)) {
                startCount++;
            }
        }
        return startCount * 2;
    }

    private calculateTitleCooccurrenceWeight(text: string, name: string): number {
        let weight = 0;
        const contextWindow = 10;
        let idx = 0;
        while ((idx = text.indexOf(name, idx)) !== -1) {
            const start = Math.max(0, idx - contextWindow);
            const end = Math.min(text.length, idx + name.length + contextWindow);
            const context = text.substring(start, end);
            for (const title of TITLE_SUFFIXES) {
                if (context.includes(title)) {
                    weight += 1;
                    break;
                }
            }
            idx += name.length;
        }
        return weight;
    }

    private buildBigramFrequencyMap(text: string): Map<string, number> {
        const freqMap = new Map<string, number>();
        const chars = text.replace(/[^\u4e00-\u9fa5]/g, '');
        let totalBigrams = 0;
        for (let i = 0; i < chars.length - 1; i++) {
            const bigram = chars.substring(i, i + 2);
            freqMap.set(bigram, (freqMap.get(bigram) || 0) + 1);
            totalBigrams++;
        }
        (freqMap as Map<string, number> & { _total?: number })._total = totalBigrams;
        return freqMap;
    }

    private calculateNgramFrequencyPenalty(name: string, freqMap: Map<string, number>): number {
        if (!ENABLE_NGRAM_FREQ_FILTER) return 0;
        if (name.length !== 2) return 0;
        const freq = freqMap.get(name) || 0;
        const total = (freqMap as Map<string, number> & { _total?: number })._total || 1;
        const ratio = freq / total;
        if (ratio > NGRAM_FREQ_THRESHOLD) {
            return NGRAM_FREQ_PENALTY;
        }
        return 0;
    }

    private calculateContextFuncWordPenalty(text: string, name: string): number {
        if (!ENABLE_CONTEXT_FUNC_WORD_CHECK) return 0;
        let penalty = 0;
        let idx = 0;
        let occurrenceCount = 0;
        let bothSidesCount = 0;
        while ((idx = text.indexOf(name, idx)) !== -1) {
            occurrenceCount++;
            const frontChar = idx > 0 ? text[idx - 1] : '';
            const backChar = idx + name.length < text.length ? text[idx + name.length] : '';
            const frontIsFunc = frontChar && CONTEXT_FUNC_WORD_FRONT.has(frontChar);
            const backIsFunc = backChar && CONTEXT_FUNC_WORD_BACK.has(backChar);
            if (frontIsFunc && backIsFunc) {
                bothSidesCount++;
            }
            idx += name.length;
        }
        if (occurrenceCount > 0 && bothSidesCount / occurrenceCount >= 0.3) {
            penalty = CONTEXT_FUNC_WORD_PENALTY;
        }
        return penalty;
    }

    private calculateVerbPrefixSuffixPenalty(name: string): number {
        if (!ENABLE_VERB_PREFIX_SUFFIX_FILTER) return 0;
        let penalty = 0;
        const surnameSet = new Set(SURNAMES.filter(s => s.length === 1));
        const firstChar = name[0];
        const lastChar = name[name.length - 1];
        if (name.length >= 2 && VERB_PREFIX_CHARS.has(firstChar)) {
            const secondChar = name[1];
            if (!surnameSet.has(secondChar)) {
                penalty += VERB_PREFIX_PENALTY;
            }
        }
        if (VERB_SUFFIX_CHARS.has(lastChar)) {
            penalty += VERB_SUFFIX_PENALTY;
        }
        return penalty;
    }

    /**
     * 用高频串挖掘补充人名校验候选（AR77 缺陷 177）。
     *
     * ## 为什么需要
     *
     * `extractNameCandidates` 用**姓氏表**（`SURNAMES` 百家姓）+ 中文人名启发式。
     * 这对本土名字有效，对**音译名完全失效**：
     *
     * 实测西幻语料的人设输出 17 个「角色」，其中 16 个是切片：
     * ```
     * 丁低声 · 石戒指 · 张卷轴 · 丁皱眉 · 钟楼敲 · 金术士 · 文是第 · 丁抓住
     * ```
     * 而真实角色 `艾琳` / `瓦伦丁` / `约里克` **一个都没识别出来** ——
     * 「艾」不在百家姓，「瓦」「约」也不是常见姓。
     *
     * ## 方案
     *
     * 复用缺陷 176 的高频串挖掘：统计全文 2–4 字串，让 LLM 挑出
     * `kind === 'character'` 的项，并入候选池。与姓氏正则**互补**。
     *
     * 挖掘失败/无 LLM 时静默跳过（不阻塞拆解）。
     *
     * @param text - 全文
     * @param paragraphs - 全文段落
     * @param nameCandidates - 姓氏正则产出的候选（会被原地追加）
     */
    private async appendMinedNameCandidates(
        text: string,
        paragraphs: string[],
        nameCandidates: string[],
    ): Promise<void> {
        if (!this.llmEnhancer) return;
        try {
            const mined = mineFrequentStrings(text, { maxCandidates: 200 });
            if (mined.length === 0) return;

            const existing = new Set(nameCandidates);
            const fresh = mined.map(item => item.word).filter(word => !existing.has(word));
            if (fresh.length === 0) return;

            const verdicts = await this.llmEnhancer.mineEntitiesWithLLM(
                fresh,
                LLMEnhancer.buildContextForDimension('personality', text, paragraphs),
            );
            const names = verdicts.filter(v => v.kind === 'character').map(v => v.name);
            if (names.length === 0) return;

            for (const name of names) {
                if (!nameCandidates.includes(name)) nameCandidates.push(name);
            }
            log.info(
                `[CharacterDeconstructor] 高频串挖掘补充人名候选：${names.length} 个`
                + `（${names.slice(0, 8).join('、')}）`,
            );
            // AR77 缺陷 238：挖掘路径也会产出「真名+修饰」碎片，归并一次
            CharacterDeconstructor.mergeCharacterFragmentsInListStatic(text, nameCandidates);
        } catch (e) {
            log.warn('[CharacterDeconstructor] 高频串挖掘补充人名失败（跳过，不影响主流程）:', e);
        }
    }

    private extractNameCandidates(text: string): string[] {
        const candidates = new Map<string, number>();
        const bigramFreqMap = ENABLE_NGRAM_FREQ_FILTER ? this.buildBigramFrequencyMap(text) : new Map<string, number>();

        for (const surname of SURNAMES) {
            const regex = new RegExp(surname + '[\\u4e00-\\u9fa5]{1,2}', 'g');
            let match;
            while ((match = regex.exec(text)) !== null) {
                const name = match[0];
                if (this.isPlausibleName(name)) {
                    candidates.set(name, (candidates.get(name) || 0) + 2);
                }
            }
        }

        // 对话归属句：`名字说/道/问……` 后面必须紧跟引号或冒号（说话内容），
        // 否则会把「他不知**道**」「在省着气**说**」这类短语碎片当成角色名。
        // 真实事故（缺陷 95）：一章正文识别出 20 个候选，16 个是「他不知/没有多/哑着嗓子」这类碎片。
        const dialoguePattern = /([\u4e00-\u9fa5]{2,4})(?:说|道|喊|叫|问|答|笑|叹|怒道|冷笑|低语|喃喃|轻声|大声|心想|暗道|暗想|默念)[\s]*[：:“"「『]/g;
        let match;
        while ((match = dialoguePattern.exec(text)) !== null) {
            const name = match[1];
            if (this.isPlausibleName(name)) {
                candidates.set(name, (candidates.get(name) || 0) + 5);
            }
        }

        // AR77 缺陷 249：姓氏正则对**单字姓**最多取 3 字（`高` + 1–2 字），
        // 4 字真名（`高冠侍者`）永远匹配不到，只留下 3 字前缀（`高冠侍`）当碎片。
        //
        // 真实数据（《莽荒纪》）：`高冠侍者` 与 `高冠侍` 各出现 6 次，
        // 归并判据（244/245）本可把 3 字前缀并进 4 字真名，但**真名不在候选表里**。
        //
        // 不能靠「放宽姓氏表」或「固定取 4 字」解决——那是另一份名单/常数。
        // 做法：对每个候选，检查它在原文中**是否总是紧跟同一个汉字**
        //（`高冠侍` 后面永远是「者」），若是则产出这个更长的形态，
        // 由 LLM 判断哪个才是完整人名。这是纯共现统计，不需要任何词表。
        const extended = this.collectTrailingExtensionCandidates(text, candidates);
        for (const [name, weight] of extended) {
            candidates.set(name, Math.max(candidates.get(name) ?? 0, weight));
        }

        for (const [name, baseWeight] of candidates.entries()) {
            const paraWeight = this.calculateParagraphStartWeight(text, name);
            const titleWeight = this.calculateTitleCooccurrenceWeight(text, name);
            const ngramPenalty = this.calculateNgramFrequencyPenalty(name, bigramFreqMap);
            const contextPenalty = this.calculateContextFuncWordPenalty(text, name);
            const verbPenalty = this.calculateVerbPrefixSuffixPenalty(name);
            const finalWeight = baseWeight + paraWeight + titleWeight - ngramPenalty - contextPenalty - verbPenalty;
            candidates.set(name, Math.max(0, finalWeight));
        }

        CharacterDeconstructor.mergeCharacterFragments(text, candidates);

        const sortedCandidates = Array.from(candidates.entries())
            .filter(([_, count]) => count >= 5)
            .sort((a, b) => b[1] - a[1])
            .map(([name]) => name);

        // 复用语义分析器的噪声词过滤，剔除动词/形容词/虚词伪人名
        //
        // AR77 缺陷 249：这里原本是 `.slice(0, 50)` —— **硬截断到 50 个候选**。
        //
        // 真实后果（《莽荒纪》全本重拆）：`高冠侍者`(6 次) 排在 50 名之外被丢弃，
        // 而同根姓氏正则产出的 `高冠侍`(6 次，`高` + 1–2 字贪婪匹配到「高冠侍」)
        // 侥幸进榜。归并判据本来能把 `高冠侍` 并进 `高冠侍者`，但真名根本不在表里，
        // 于是报告里留下的偏偏是被截断的那个碎片。
        //
        // 这也是用户明确的规矩：「不用名单、不靠常数拍板，交给 LLM 判断」。
        // 数量上限就是另一种名单——它假定「第 51 名以后都不重要」。
        // 现在不设上限，交给统计门槛（count >= 5）+ LLM 校验筛选；
        // 分段路径下每段候选数远小于 50，这条截断只会误伤，
        // 全量路径下由 verifyCharactersWithLLM 的 Top-N + 可疑度加权兜住成本。
        return SemanticAnalyzer.filterNoiseWords(sortedCandidates);
    }

    /**
     * 找出「候选名在原文中总是紧跟同一个字」形成的更长形态（AR77 缺陷 249）。
     *
     * ## 为什么需要
     *
     * 姓氏正则 `surname + [\u4e00-\u9fa5]{1,2}` 对单字姓最多取 3 字：
     * `高冠侍者`（4 字）永远匹配不到，只留下 `高冠侍`（3 字）当候选。
     * 而 244/245 的反向归并要「长名也在候选表里」才能工作。
     *
     * ## 判据（纯共现，无词表）
     *
     * 对每个候选 C，统计它在原文中的**紧邻后继字符**：
     * - `高冠侍` 的 6 次出现，后继全是 `者` → 产出 `高冠侍者`
     * - `纪宁` 的后继分散（说/点/笑/道…）→ 不产出长名
     *
     * 阈值：后继字符唯一且占比 ≥ 0.8 时才产出。这是「这个词在原文里
     * 从不单独出现」的统计表述，不需要任何白名单/黑名单。
     *
     * @param text - 全文或分段文本
     * @param candidates - 已有候选表（用于取其权重作为长名初值）
     * @returns 新发现的长名 → 权重
     */
    private collectTrailingExtensionCandidates(
        text: string,
        candidates: Map<string, number>,
    ): Map<string, number> {
        const out = new Map<string, number>();
        for (const [name, weight] of candidates) {
            if (name.length < 2 || name.length > 4) continue;
            const followers = new Map<string, number>();
            let total = 0;
            let idx = 0;
            while ((idx = text.indexOf(name, idx)) !== -1) {
                const next = text[idx + name.length];
                idx += name.length;
                if (!next || !isChineseChar(next)) continue;
                total += 1;
                followers.set(next, (followers.get(next) ?? 0) + 1);
            }
            if (total < 3) continue;
            // 后继字符唯一（说明这个词从不单独出现）
            if (followers.size !== 1) continue;
            const [follower, count] = Array.from(followers.entries())[0];
            if (count / total < 0.8) continue;
            // 不能是「名字 + 说话动词」——那不是更长的人名，是碎片
            //（`夏皇摇头` 这类由 238 的正向归并处理，不该在这里产出候选）
            if (DIALOGUE_VERBS.some(v => v.startsWith(follower))) continue;
            const extended = name + follower;
            if (candidates.has(extended)) continue;
            out.set(extended, weight);
        }
        return out;
    }

    /**
     * 把「真名 + 2 字修饰」的碎片归并回真名（AR77 缺陷 238）。
     *
     * ## 问题
     *
     * `dialoguePattern` 与姓氏正则都做「最长匹配」，而中文里「名字 + 修饰 + 说话动词」
     * 极其常见，导致大量碎片：
     *
     * | 碎片 | 原文 | 真名 |
     * |---|---|---|
     * | 夏皇摇头 | 「夏皇摇头道，」 | 夏皇 |
     * | 纪宁轻声 | 「纪宁轻声感叹。」 | 纪宁 |
     * | 纪宁恭敬 | 「纪宁恭敬道。」 | 纪宁 |
     *
     * 实测《莽荒纪》：`dialoguePattern` 捕获 1,446 种，4 字捕获占 79.5%，
     * 几乎全是这类拼接。人设报告 134 个「主要人物」里 36 个是碎片。
     *
     * ## 判据（实测验证）
     *
     * 候选 C（≥3 字），若 `C.slice(0, -2)` 本身 ≥2 字、出现次数 ≥ C 的 10 倍、
     * 且绝对值 ≥100 次 → C 是碎片。
     *
     * **前缀必须 ≥2 字**：单字前缀是姓氏，天然高频（「纪」47,854 次），
     * 不加这条会把「纪九火」「孔秀连」「白水泽」全误杀。
     *
     * 实测：7 个碎片全中，13 个真名全保。
     *
     * ## 为什么是独立方法
     *
     * 两条提取路径（`dialoguePattern` + 高频串挖掘）都会产生碎片，
     * 归并必须在**两条路径都跑完之后**做。抽成方法供两处调用。
     *
     * @param text - 全文（用于统计出现次数）
     * @param candidates - 候选权重表（原地修改）
     */
    static mergeCharacterFragments(text: string, candidates: Map<string, number>): void {
        const occurrencesOf = (s: string): number => {
            let n = 0;
            let i = 0;
            while ((i = text.indexOf(s, i)) !== -1) { n += 1; i += s.length; }
            return n;
        };
        // 依次尝试剥离 1 字与 2 字后缀（中文名 2-3 字，碎片可能是「2字名+1字」或「2字名+2字」）。
        // 「纪宁连」= 2字名 + 1字 → 去1字命中「纪宁」；
        // 「纪宁轻声」= 2字名 + 2字 → 去1字是「纪宁轻」(低频)，去2字才命中「纪宁」。
        //
        // 单字姓氏（纪/孔/孟/丹/白）天然高频，靠 parent.length < 2 排除：
        // 「纪九火」去2字只剩「纪」（1字），不会被误判。
        const fragmentToParent = new Map<string, string>();
        for (const name of candidates.keys()) {
            if (name.length < 3) continue;
            const childCount = occurrencesOf(name);
            if (childCount === 0) continue;
            for (const cut of [1, 2]) {
                const parent = name.slice(0, -cut);
                if (parent.length < 2) continue;
                const parentCount = occurrencesOf(parent);
                if (parentCount >= childCount * 10 && parentCount >= 100) {
                    fragmentToParent.set(name, parent);
                    break;
                }
            }
        }
        if (fragmentToParent.size > 0) {
            for (const [child, parent] of fragmentToParent) {
                const childWeight = candidates.get(child) ?? 0;
                candidates.set(parent, (candidates.get(parent) ?? 0) + Math.floor(childWeight * 0.5));
                candidates.delete(child);
            }
            log.info(
                `[CharacterDeconstructor] 归并 ${fragmentToParent.size} 个「真名+修饰」碎片: `
                + Array.from(fragmentToParent.keys()).slice(0, 8).join('、'),
            );
        }

        // AR77 缺陷 244：反向归并——短名是长名的截断时，主名应选长名。
        //
        // 238 的判据（parentCount >= childCount * 10）只处理「长名是碎片」：
        //   纪宁轻声(144) → 纪宁(43929)，短名是长名的 300 倍
        //
        // 但存在相反情形——短名是长名的截断：
        //   高冠侍(6) vs 高冠侍者(6)，两者相当
        //
        // 区分依据就是次数比：短名次数 <= 长名 / 0.8 时（即长名 >= 短名 * 0.8），
        // 长名不是碎片而是完整真名；短名是它的截断，应归并进长名。
        //
        // 注意：像「侯五城(140) vs 侯五城主(77)」这种长名次数远低于短名的，
        // 本条不触发（77 < 112）；实测 LLM 会给「侯五城」0.05 直接剔除。
        const shiftToLonger = new Map<string, string>();
        const allNames = [...candidates.keys()];
        for (const name of allNames) {
            if (name.length < 2) continue;
            const shorterCount = occurrencesOf(name);
            if (shorterCount === 0) continue;
            for (const add of [1, 2]) {
                const longer = allNames.find(
                    // AR77 缺陷 245：短名可能出现在长名的**前缀或后缀**位置。
                    // 「百微」→「北山百微」是后缀（姓+名），只查 startsWith 会漏掉。
                    k => k.length === name.length + add
                        && (k.startsWith(name) || k.endsWith(name)),
                );
                if (!longer) continue;
                const longerCount = occurrencesOf(longer);
                if (longerCount >= shorterCount * 0.8 && longerCount >= 3) {
                    shiftToLonger.set(name, longer);
                    break;
                }
            }
        }
        if (shiftToLonger.size > 0) {
            for (const [child, parent] of shiftToLonger) {
                const childWeight = candidates.get(child) ?? 0;
                candidates.set(parent, (candidates.get(parent) ?? 0) + Math.floor(childWeight * 0.5));
                candidates.delete(child);
            }
            log.info(
                `[CharacterDeconstructor] 反向归并 ${shiftToLonger.size} 个「截断短名」: `
                + Array.from(shiftToLonger.keys()).slice(0, 8).join('、'),
            );
        }
    }

    /**
     * 对字符串数组形式的候选做碎片归并（AR77 缺陷 238）。
     *
     * 高频串挖掘路径产出的是 string[]，没有权重表；这里按「出现次数」当权重
     * 构造临时表，归并后回写。
     *
     * @param text - 全文
     * @param names - 候选名数组（原地修改）
     */
    static mergeCharacterFragmentsInListStatic(text: string, names: string[]): void {
        const map = new Map<string, number>();
        for (const n of names) map.set(n, 1);
        CharacterDeconstructor.mergeCharacterFragments(text, map);
        names.length = 0;
        names.push(...map.keys());
    }

    private countCharacterMentions(text: string, names: string[]): Map<string, { count: number; positions: number[] }> {
        const result = new Map<string, { count: number; positions: number[] }>();

        for (const name of names) {
            const positions: number[] = [];
            let count = 0;
            let idx = 0;
            while ((idx = text.indexOf(name, idx)) !== -1) {
                count++;
                positions.push(idx);
                idx += name.length;
            }
            if (count > 0) {
                result.set(name, { count, positions });
            }
        }

        return result;
    }

    private buildCharacters(
        text: string,
        paragraphs: string[],
        mentions: Map<string, { count: number; positions: number[] }>,
        totalLength: number
    ): Character[] {
        const characters: Character[] = [];
        const totalMentions = Array.from(mentions.values()).reduce((sum, m) => sum + m.count, 0);
        const allNames = Array.from(mentions.keys());
        let charIndex = 0;

        for (const [name, data] of mentions.entries()) {
            const firstAppearance = data.positions[0] / totalLength;
            const lastAppearance = data.positions[data.positions.length - 1] / totalLength;
            const mentionCount = data.count;

            const mentionRatio = mentionCount / Math.max(totalMentions, 1);
            let role: Character['role'] = 'minor';

            if (charIndex === 0) {
                role = 'protagonist';
            } else if (mentionRatio > 0.15) {
                role = 'deuteragonist';
            } else if (mentionRatio > 0.05) {
                role = 'supporting';
            }

            const appearanceDesc = this.extractAppearance(text, name);
            const personality = this.extractPersonality(text, name);
            // AR77 缺陷 316：能力归属需要全角色名做分句主语/引语说话人判定。
            const abilities = this.extractAbilities(text, name, allNames);
            const background = this.extractBackground(text, name);
            const gender = this.detectGender(text, name, allNames);
            const aliases = this.findAliases(text, name);
            const growthStages = this.extractGrowthStages(text, name, totalLength);

            characters.push({
                id: `char_${charIndex}`,
                name,
                aliases,
                role,
                gender,
                appearance: appearanceDesc,
                personality,
                abilities,
                background,
                firstAppearance: this.clamp01(firstAppearance),
                lastAppearance: this.clamp01(lastAppearance),
                appearanceCount: data.positions.length,
                mentionCount,
                growthStages,
                relationships: []
            });

            charIndex++;
        }

        return characters.sort((a, b) => b.mentionCount - a.mentionCount);
    }

    private extractAppearance(text: string, name: string): string | undefined {
        const descriptions: string[] = [];
        const contextWindow = 100;

        for (const keyword of this.appearanceKeywordSet) {
            let idx = 0;
            while ((idx = text.indexOf(keyword, idx)) !== -1) {
                const start = Math.max(0, idx - contextWindow);
                const end = Math.min(text.length, idx + keyword.length + contextWindow);
                const context = text.substring(start, end);

                if (context.includes(name)) {
                    // AR77 缺陷 310：窗口里有名字不代表抽出来的句子有名字——
                    // extractSentence 只按关键词定位，窗口里另一半可能是别人的句子。
                    const sentence = this.extractOwnedSentence(context, keyword, name);
                    if (sentence && !descriptions.includes(sentence)) {
                        descriptions.push(sentence);
                    }
                }
                idx += keyword.length;
            }
        }

        return descriptions.length > 0 ? descriptions.join('；') : undefined;
    }

    /**
     * 在窗口上下文中取「同时含关键词与角色名」的整句（AR77 缺陷 310）。
     *
     * ## 问题
     *
     * 旧调用链 `if (context.includes(name)) { const s = extractSentence(context, keyword) }`
     * 只验证 **±80~120 字窗口**里出现了名字，然后 `extractSentence` 只按**关键词**
     * 边界切句——切出来的句子本身可以完全不含该角色：
     * - 《莽荒纪》161 角色：growthStages 745/843 条、characterArc 1063/1158 条的
     *   句子里根本没有角色名；appearance 66 人（纪宁 20/23）、background 101 人
     *   的摘要全部混入了别人的句子；
     * - 纪宁的能力出现「用剑/逃命/传说中/两条」——实为虞祁、小青、北冥道君、别人的能力。
     *
     * ## 判据
     *
     * 找到关键词（或名字）所在句；只有**同一句**同时包含 roleName 与 keyword 才返回。
     * 若窗口跨越句界，则用第二个名字/关键词的位置重新取句。
     *
     * @param context - 窗口上下文（±80~120 字）
     * @param keyword - 触发词
     * @param roleName - 角色名
     * @returns 匹配的句子；同句无角色名时返回 ''
     */
    private extractOwnedSentence(context: string, keyword: string, roleName: string): string {
        // AR77 缺陷 310/314：窗口内可能有多个关键词出现，逐一取句；
        // 只接受「同句同时含 keyword 与 roleName」的句子，避免把窗口里
        // 别人的句子（纪宁 20/23 条 appearance、745/843 条 growthStages 曾混入）当成本人的。
        let from = 0;
        while (from < context.length) {
            const keywordIdx = context.indexOf(keyword, from);
            if (keywordIdx === -1) return '';
            let start = keywordIdx;
            while (start > 0 && !/[。！？!?；;\n]/.test(context[start - 1])) start -= 1;
            let end = keywordIdx + keyword.length;
            while (end < context.length && !/[。！？!?；;\n]/.test(context[end])) end += 1;
            if (end < context.length) end += 1;
            const sentence = context.slice(start, end).trim();
            if (sentence.includes(roleName) && sentence.includes(keyword)) return sentence;
            from = keywordIdx + keyword.length;
        }
        return '';
    }

    private extractPersonality(text: string, name: string): string[] {
        const evidenceMap = this.collectPersonalityEvidence(text, name);
        if (evidenceMap.size === 0) {
            return [];
        }

        const allowedTags = this.buildAllowedPersonalityTags();
        const candidates = Array.from(evidenceMap.values())
            .map(item => ({
                trait: item.trait,
                score: this.scorePersonalityEvidence(item),
                evidenceCount: item.evidence.length,
            }))
            .filter(item => this.isValidPersonalityTag(item.trait, allowedTags) && item.score >= 1.5)
            .sort((a, b) => {
                if (b.score !== a.score) return b.score - a.score;
                if (b.evidenceCount !== a.evidenceCount) return b.evidenceCount - a.evidenceCount;
                return a.trait.localeCompare(b.trait, 'zh-CN');
            })
            .slice(0, 8)
            .map(item => item.trait);

        return candidates;
    }

    /**
     * 判断行为词是否以该角色为主体发起。
     * 主体判定规则（按优先级）：
     * 1. 行为词紧邻角色名（"紫川秀大笑"、"秀儿沉思"）→ 强主体
     * 2. 同一句子中角色名在行为词之前，且中间没有他人名/代词隔断 → 中主体
     * 3. 仅在段落共现但句子不含角色名 → 弱主体（观察者/被提及）
     */
    private judgeBehaviorSubject(paragraph: string, name: string, behaviorWord: string): 'strong' | 'medium' | 'weak' {
        // 强主体：紧邻匹配（允许"道/说/喊"等言说动词和标点间隔）
        const strongPattern = new RegExp(
            `${name}(?:道|说|喊|叫|问|答|笑|叹|怒|想|心想|暗道|低声|高声|沉声|轻声|缓缓|突然|转身|抬头|低头|皱眉|摇头|点头|站起|坐下|沉默|沉思)?[，。！？：；、\\s]*${behaviorWord}`,
            'u'
        );
        if (strongPattern.test(paragraph)) {
            return 'strong';
        }

        // 中主体：同一句子中角色名在行为词之前
        const sentences = paragraph.match(/[^。！？；]+[。！？；]?/gu) || [];
        for (const sentence of sentences) {
            const nameIdx = sentence.indexOf(name);
            const wordIdx = sentence.indexOf(behaviorWord);
            if (nameIdx !== -1 && wordIdx !== -1 && nameIdx < wordIdx) {
                return 'medium';
            }
        }

        return 'weak';
    }

    private collectPersonalityEvidence(text: string, name: string): Map<string, { trait: string; evidence: string[]; hits: number; paragraphs: Set<number>; subjectScore: number }> {
        const behaviorTraits = this.adaptiveGenreConfig.behaviorTraits;
        const evidenceMap = new Map<string, { trait: string; evidence: string[]; hits: number; paragraphs: Set<number>; subjectScore: number }>();

        if (!behaviorTraits || behaviorTraits.length === 0) {
            return evidenceMap;
        }

        const paragraphs = this.splitParagraphs(text);
        for (const { word, trait } of behaviorTraits) {
            for (let i = 0; i < paragraphs.length; i++) {
                const paragraph = paragraphs[i];
                if (!paragraph.includes(name) || !paragraph.includes(word)) {
                    continue;
                }

                const context = this.extractSentence(paragraph, word) || paragraph;
                if (!context.includes(name)) {
                    continue;
                }

                const subject = this.judgeBehaviorSubject(paragraph, name, word);
                // 弱主体（观察者/被提及）不计入性格证据，避免把他人行为误贴到角色身上
                if (subject === 'weak') {
                    continue;
                }

                const normalized = this.normalizeTraitText(trait);
                if (!normalized) {
                    continue;
                }

                const current = evidenceMap.get(normalized) ?? {
                    trait: normalized,
                    evidence: [],
                    hits: 0,
                    paragraphs: new Set<number>(),
                    subjectScore: 0
                };

                // 强主体权重 2，中主体权重 1
                const weight = subject === 'strong' ? 2 : 1;
                current.hits += weight;
                current.subjectScore += weight;
                current.paragraphs.add(i);
                if (!current.evidence.includes(context)) {
                    current.evidence.push(context);
                }
                evidenceMap.set(normalized, current);
            }
        }

        return evidenceMap;
    }

    private scorePersonalityEvidence(item: { evidence: string[]; hits: number; paragraphs: Set<number>; subjectScore?: number }): number {
        // 兼容旧调用（无 subjectScore 字段）
        const subjectBonus = (item.subjectScore ?? item.hits) * 0.5;
        return item.hits + item.paragraphs.size * 0.75 + Math.min(item.evidence.length, 3) * 0.5 + subjectBonus;
    }

    private buildAllowedPersonalityTags(): Set<string> {
        const allowed = new Set<string>();
        for (const tag of this.genreConfig.personalityTags || []) {
            const normalized = this.normalizeTraitText(tag);
            if (normalized) {
                allowed.add(normalized);
            }
        }
        for (const { trait } of this.adaptiveGenreConfig.behaviorTraits || []) {
            const normalized = this.normalizeTraitText(trait);
            if (normalized) {
                allowed.add(normalized);
            }
        }
        return allowed;
    }

    private normalizeTraitText(text: string): string {
        return text.trim().replace(/[“”"'‘’\s。、，,；;：:!?！？·•]/g, '');
    }

    private isValidPersonalityTag(tag: string, allowedTags: Set<string>): boolean {
        const normalized = this.normalizeTraitText(tag);
        if (!normalized) return false;
        if (normalized.length < 2 || normalized.length > 8) return false;
        if (/[0-9]/.test(normalized)) return false;
        if (/^(?:的|了|呢|吗|吧|啊|呀|嘛|和|与|及|在|是|有|很|更|最|还|才|就|被|把)$/.test(normalized)) return false;
        if (/(?:一面|方面|样子|感觉|状态|气质|角色|人格|性格|知的一面|那才是|和镇定万)$/u.test(normalized)) return false;
        return allowedTags.size === 0 || allowedTags.has(normalized);
    }

    /**
     * 为 LLM 增强构造角色上下文。
     *
     * 将 behaviorTraits 命中的段落按全文均匀采样（避免只取开头 5 段），
     * 确保 LLM 能看到全文中后期的行为变化。
     *
     * 采样策略：
     * - 对命中段落按原文顺序排列
     * - 从首、中 1/3、中 2/3、尾四个区间各取最多 2 段
     * - 总字符上限 2000 字
     */
    private buildPersonalityContext(text: string, name: string, maxChars: number = 2000): string {
        const paragraphs = this.splitParagraphs(text);
        const behaviorTraits = this.adaptiveGenreConfig.behaviorTraits || [];

        // 收集所有命中的段落（含 name + 至少一个行为词）
        const scored: { paragraph: string; index: number }[] = [];
        for (let i = 0; i < paragraphs.length; i++) {
            const paragraph = paragraphs[i];
            if (!paragraph.includes(name)) continue;

            let score = 0;
            for (const { word } of behaviorTraits) {
                if (paragraph.includes(word)) score += 1;
            }
            if (score > 0) {
                scored.push({ paragraph, index: i });
            }
        }

        // 无命中时取全文均匀采样含 name 的段落
        if (scored.length === 0) {
            for (let i = 0; i < paragraphs.length; i++) {
                if (paragraphs[i].includes(name)) {
                    scored.push({ paragraph: paragraphs[i], index: i });
                }
            }
        }

        if (scored.length === 0) return '';
        if (scored.length <= 5) {
            return scored.map(s => s.paragraph).join('\n\n').slice(0, maxChars);
        }

        // 均匀采样：首、中 1/3、中 2/3、尾四个区间各取最多 2 段
        const sampled: string[] = [];
        const total = scored.length;
        const intervals = [
            [0, Math.floor(total * 0.25)],
            [Math.floor(total * 0.25), Math.floor(total * 0.5)],
            [Math.floor(total * 0.5), Math.floor(total * 0.75)],
            [Math.floor(total * 0.75), total]
        ];

        for (const [start, end] of intervals) {
            const slice = scored.slice(start, Math.max(end, start + 1));
            // 每区间取首尾各 1 段
            if (slice.length > 0) {
                sampled.push(slice[0].paragraph);
            }
            if (slice.length > 1) {
                sampled.push(slice[slice.length - 1].paragraph);
            }
        }

        return sampled.join('\n\n').slice(0, maxChars);
    }

    private async enhanceCharacterPersonalityWithLLM(
        text: string,
        paragraphs: string[],
        result: CharacterAnalysisResult,
        signal?: AbortSignal,
    ): Promise<CharacterAnalysisResult> {
        const target = result.mainCharacter ?? result.characters[0];
        if (!target) {
            return result;
        }

        const contextText = this.buildPersonalityContext(text, target.name) || LLMEnhancer.buildContextForDimension('personality', text, paragraphs);
        if (!contextText.trim()) {
            return result;
        }

        const enhanced = await this.llmEnhancer!.enhanceWithLLM<{ personality?: string[]; evidence?: string[] }>({
            dimension: 'personality',
            text: contextText,
            genreConfig: this.adaptiveGenreConfig,
            existingResult: {
                personality: target.personality,
                evidence: []
            },
            signal,
        });

        if (!enhanced.success || !enhanced.data) {
            return result;
        }

        const allowedTags = this.buildAllowedPersonalityTags();
        const merged = [
            ...target.personality,
            ...(enhanced.data.personality || [])
        ]
            .map(tag => this.normalizeTraitText(tag))
            .filter(tag => this.isValidPersonalityTag(tag, allowedTags))
            .filter((tag, index, array) => array.indexOf(tag) === index)
            .slice(0, 8);

        if (merged.length === 0) {
            return result;
        }

        const characters = result.characters.map(char =>
            char.id === target.id ? { ...char, personality: merged } : char
        );
        const mainCharacter = result.mainCharacter?.id === target.id
            ? { ...result.mainCharacter, personality: merged }
            : result.mainCharacter;

        return {
            ...result,
            characters,
            mainCharacter,
        };
    }

    private extractAbilities(text: string, name: string, rosterNames?: string[]): string[] {
        // 从 adaptiveGenreConfig.abilityKeywords 读取能力词
        const abilityKeywords = this.adaptiveGenreConfig.abilityKeywords;
        if (!abilityKeywords || abilityKeywords.length === 0) {
            return [];
        }

        const abilities: string[] = [];
        const contextWindow = 80;
        // AR77 缺陷 316：同句含名 ≠ 能力属于该角色。纪宁的句子
        //「木晓真人看纪宁表情，不由感叹：“我并不擅长治病…”」里「治病」属于木晓真人；
        //「九莲说道，“…我的莲花法术…纪宁师弟…”」里「莲花法术」属于九莲；
        //「江三思摇头，“…等他掌握部落大权，以他对纪宁的仇恨…”」里「部落大权」属于江三思。
        // 用分句主语 / 引语说话人归属（纯句法），把「同句提到」降级为「同句属于」。
        const namesRe = rosterNames && rosterNames.length > 0
            ? this.buildNameRegex(rosterNames)
            : null;

        for (const keyword of abilityKeywords) {
            let idx = 0;
            while ((idx = text.indexOf(keyword, idx)) !== -1) {
                const start = Math.max(0, idx - contextWindow);
                const end = Math.min(text.length, idx + keyword.length + contextWindow);
                const context = text.substring(start, end);

                if (context.includes(name)) {
                    // AR77 缺陷 310：窗口含名 ≠ 句子含名——必须同句含角色名才算他的能力。
                    const sentence = this.extractOwnedSentence(context, keyword, name);
                    if (sentence && (!namesRe || this.isKeywordOwnedByRole(sentence, keyword, name, namesRe))) {
                        const ability = this.extractAbilityName(sentence, keyword);
                        if (ability && this.isValidAbilityName(ability) && !abilities.includes(ability)) {
                            abilities.push(ability);
                        }
                    }
                }
                idx += keyword.length;
            }
        }

        return abilities.slice(0, 10);
    }

    /**
     * 构造角色名主正则（长名优先，避免短名先吃掉长名）。
     *
     * @param names - 角色名/别名集合
     * @returns 全局匹配正则
     */
    private buildNameRegex(names: string[]): RegExp {
        const uniq = Array.from(new Set(names.filter(n => typeof n === 'string' && n.length >= 2)))
            .sort((a, b) => b.length - a.length);
        if (uniq.length === 0) return /(?!)/g;
        const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(uniq.map(escapeRe).join('|'), 'g');
    }

    /**
     * 判断关键词（能力/属性词）是否归属指定角色（AR77 缺陷 316）。
     *
     * ## 判据（纯句法，不依赖词表）
     *
     * 1. **引语内**：关键词位于引号内时，看引号内关键词之前最近出现的角色名
     *    （「这纪宁擅长用剑」→ 纪宁）；引号内没有名字时，看引号前归属分句的
     *    **主语**（「木晓真人看纪宁表情，不由感叹：“我并不擅长治病”」→ 木晓真人，
     *    而不是被提到的纪宁）。
     * 2. **叙述句**：取关键词所在分句，先看分句内关键词之前的名字（最后出现者），
     *    再看关键词之后的名字（「擅长攻伐的纪宁」），都没有时回退到前面最近
     *    分句的主语（第一个名字）。
     *
     * @param sentence - 含关键词与角色名的整句
     * @param keyword - 触发词（擅长/精通/掌握/功法…）
     * @param roleName - 待判角色名
     * @param namesRe - 全角色名主正则（全局模式）
     * @returns 关键词是否属于该角色
     */
    private isKeywordOwnedByRole(
        sentence: string,
        keyword: string,
        roleName: string,
        namesRe: RegExp,
    ): boolean {
        const idx = sentence.indexOf(keyword);
        if (idx === -1) return false;
        const namesIn = (str: string): string[] => {
            if (!str) return [];
            namesRe.lastIndex = 0;
            const out: string[] = [];
            let m: RegExpExecArray | null;
            while ((m = namesRe.exec(str)) !== null) out.push(m[0]);
            return out;
        };
        const pre = sentence.slice(0, idx);
        const openPos = Math.max(pre.lastIndexOf('“'), pre.lastIndexOf('"'), pre.lastIndexOf('「'), pre.lastIndexOf('『'));
        const closePos = Math.max(pre.lastIndexOf('”'), pre.lastIndexOf('"'), pre.lastIndexOf('」'), pre.lastIndexOf('』'));
        const inQuote = openPos > closePos;
        if (inQuote) {
            const quoteEnds = [
                sentence.indexOf('”', idx), sentence.indexOf('"', idx),
                sentence.indexOf('」', idx), sentence.indexOf('』', idx),
            ].filter(x => x !== -1);
            const qEnd = quoteEnds.length > 0 ? Math.min(...quoteEnds) : sentence.length;
            const quoteText = sentence.slice(openPos + 1, qEnd);
            const kq = quoteText.indexOf(keyword);
            const before = quoteText.slice(0, kq === -1 ? quoteText.length : kq);
            const inQ = namesIn(before);
            if (inQ.length > 0) return inQ[inQ.length - 1] === roleName;
            // 引语内没有点名主语 → 说话人 = 引语前归属分句的主语（第一个名字）
            const attrClauses = sentence.slice(0, openPos).split(/[，,；;。！？：:\n]/);
            for (let i = attrClauses.length - 1; i >= 0; i -= 1) {
                const ns = namesIn(attrClauses[i]);
                if (ns.length > 0) return ns[0] === roleName;
            }
            return false;
        }
        const CLAUSE = /[，,；;：:。！？\n]/;
        let cs = idx;
        while (cs > 0 && !CLAUSE.test(sentence[cs - 1])) cs -= 1;
        let ce = idx;
        while (ce < sentence.length && !CLAUSE.test(sentence[ce])) ce += 1;
        const clause = sentence.slice(cs, ce);
        const kIn = clause.indexOf(keyword);
        const beforeClause = namesIn(clause.slice(0, kIn));
        if (beforeClause.length > 0) return beforeClause[beforeClause.length - 1] === roleName;
        const afterClause = namesIn(clause.slice(kIn + keyword.length));
        if (afterClause.length > 0) return afterClause[0] === roleName;
        const prevClauses = sentence.slice(0, cs).split(CLAUSE);
        for (let i = prevClauses.length - 1; i >= 0; i -= 1) {
            const ns = namesIn(prevClauses[i]);
            if (ns.length > 0) return ns[0] === roleName;
        }
        return false;
    }

    private extractBackground(text: string, name: string): string | undefined {
        const descriptions: string[] = [];
        const contextWindow = 120;

        for (const keyword of this.backgroundKeywordSet) {
            let idx = 0;
            while ((idx = text.indexOf(keyword, idx)) !== -1) {
                const start = Math.max(0, idx - contextWindow);
                const end = Math.min(text.length, idx + keyword.length + contextWindow);
                const context = text.substring(start, end);

                if (context.includes(name)) {
                    // AR77 缺陷 310：同句必须含角色名（旧实现窗口含名就收，混入他人句子）。
                    const sentence = this.extractOwnedSentence(context, keyword, name);
                    if (sentence && !descriptions.includes(sentence)) {
                        descriptions.push(sentence);
                    }
                }
                idx += keyword.length;
            }
        }

        return descriptions.length > 0 ? descriptions.join('；') : undefined;
    }

    /**
     * 清理「名字被更长角色名吞掉」的重复条目（AR77 缺陷 302）。
     *
     * ## 问题
     *
     * 分段聚合后同一人可能以「短名 + 长名」各占一条（如 `黎星` 与 `黎星宫主`、
     * `白邬` 与 `白邬祖神`），短名的实体统计仍独立存在。
     * 若一个短名的出现**绝大多数**都落在更长角色名的出现区间内，它就不是独立角色。
     *
     * 判据（纯统计，不用词表）：短名 S 是长名 L（角色表内）的子串，且 S 的总出现中
     * ≥ 85% 落在 L 的出现区间里 → 把 S 合并进 L（别名并入、计数累加），**不**动
     * 那些独立出现占比高的短名（例如「老祖」大多独立使用，是泛称，交给 LLM 校验）。
     *
     * @param text - 全文
     * @param characters - 角色表（原地修改）
     */
    private dropSubstringDuplicateCharacters(text: string, characters: Character[]): Map<string, string> {
        const remapId = new Map<string, string>();
        if (characters.length < 2) return remapId;
        const remove = new Set<Character>();
        for (const short of characters) {
            if (remove.has(short) || short.name.length < 2) continue;
            const longerMatches = characters.filter(c =>
                c !== short && c.name.length > short.name.length && c.name.includes(short.name),
            );
            if (longerMatches.length === 0) continue;

            // 统计短名总出现次数，以及落在任一更长角色名区间内的次数
            const intervals: Array<{ start: number; end: number }> = [];
            for (const longer of longerMatches) {
                let i = 0;
                while ((i = text.indexOf(longer.name, i)) !== -1) {
                    intervals.push({ start: i, end: i + longer.name.length });
                    i += longer.name.length;
                }
            }
            if (intervals.length === 0) continue;
            let total = 0;
            let inside = 0;
            let idx = 0;
            while ((idx = text.indexOf(short.name, idx)) !== -1) {
                total += 1;
                const pos = idx;
                if (intervals.some(iv => pos >= iv.start && pos + short.name.length <= iv.end)) inside += 1;
                idx += short.name.length;
            }
            if (total < 3 || inside / total < 0.8) continue;

            // 合并进出现次数最多的那个更长角色
            let target = longerMatches[0];
            let targetCount = -1;
            for (const longer of longerMatches) {
                const cnt = Number(longer.appearanceCount ?? 0);
                if (cnt > targetCount) { targetCount = cnt; target = longer; }
            }
            const aliasSet = new Set([...(target.aliases ?? []), short.name]);
            aliasSet.delete(target.name);
            target.aliases = Array.from(aliasSet).slice(0, 10);
            target.appearanceCount = Number(target.appearanceCount ?? 0) + Number(short.appearanceCount ?? 0);
            target.mentionCount = Number(target.mentionCount ?? 0) + Number(short.mentionCount ?? 0);
            if (short.id && target.id) remapId.set(String(short.id), String(target.id));
            remove.add(short);
        }
        if (remove.size === 0) return remapId;
        const kept = characters.filter(c => !remove.has(c));
        characters.length = 0;
        characters.push(...kept);
        return remapId;
    }

    /**
     * AR77 缺陷 306：名字是否**独立出现**在句子里，而不是更长名字的一部分。
     *
     * 例：`老祖` 在「菩提老祖也喜欢她」里只是 `菩提` 的别名片段——
     * 句子级共现/关系历史不能把 `老祖` 当成独立角色与 `菩提` 配对。
     * 当 `otherName` 包含 `name` 时，先剥掉 `otherName` 的全部出现再查。
     *
     * @param sentence - 句子
     * @param name - 待查名字
     * @param otherName - 同句另一个名字
     * @returns 是否独立出现
     */
    private containsNameOutsideOther(sentence: string, name: string, otherName: string): boolean {
        // 复合称呼：otherName + name 或 name + otherName（如 菩提 + 老祖 = 菩提老祖）
        let cleaned = sentence;
        const compounds = new Set<string>();
        if (otherName.includes(name)) compounds.add(otherName);
        compounds.add(otherName + name);
        compounds.add(name + otherName);
        let changed = true;
        while (changed) {
            changed = false;
            for (const c of compounds) {
                if (c.length <= name.length) continue;
                if (cleaned.includes(c)) {
                    cleaned = cleaned.split(c).join('\u0000'.repeat(c.length));
                    changed = true;
                }
            }
        }
        return cleaned.includes(name);
    }

    /**
     * 角色性别判定（AR77 缺陷 303）。
     *
     * ## 旧实现的问题
     *
     * 旧实现取每个名字出现位置 ±50 字窗口，数窗口里出现多少个「他/她/
     * 男子/女子」等词——窗口里提的往往是**别人**（「尉迟雪看着儿子」
     * 的「他」指儿子），于是《莽荒纪》报告 116 male / 3 female / 20 unknown：
     * 尉迟雪、苏尤姬、九莲被判 unknown/male，吕祖被判 female。
     *
     * ## 现在的判据
     *
     * 1. 名字本身的性别词尾/称谓（女将/郡主/公子/老者）优先；
     * 2. 句子作用域：只统计「同时提到该角色的句子」里的代词；
     * 3. 代词归属：排除「他们/她们/其他/他日/其她」等组合词后，
     *    句子只提到该角色或该角色是句首主语时归他；
     * 4. 名字后紧跟称谓（姑娘/师姐/公子/老者）按称谓计票；
     * 5. 证据不足判 `unknown`，不硬猜。
     *
     * @param text - 全文或分段文本
     * @param name - 角色名
     * @param rosterNames - 同段的全部候选名（用于多名称句子的主语归属）
     * @returns 性别
     */
    private detectGender(
        text: string,
        name: string,
        rosterNames: string[] = [],
    ): 'male' | 'female' | 'unknown' {
        if (FEMALE_NAME_SUFFIX.test(name)) return 'female';
        if (MALE_NAME_SUFFIX.test(name)) return 'male';

        const roster = [...new Set([name, ...rosterNames.filter(n => n && n !== name)])]
            .sort((a, b) => b.length - a.length);
        const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const master = new RegExp(roster.map(escapeRe).join('|'), 'g');

        let maleScore = 0;
        let femaleScore = 0;
        let titleMale = 0;
        let titleFemale = 0;

        const SENTENCE_BOUND = /[。！？；\n]/;
        const seenSentences = new Set<string>();
        let idx = 0;
        while ((idx = text.indexOf(name, idx)) !== -1) {
            let start = idx;
            while (start > 0 && !SENTENCE_BOUND.test(text[start - 1])) start -= 1;
            let end = idx + name.length;
            while (end < text.length && !SENTENCE_BOUND.test(text[end])) end += 1;
            const nameEnd = idx + name.length;
            idx += name.length;
            const sentence = text.slice(start, end);
            if (seenSentences.has(sentence)) continue;
            seenSentences.add(sentence);

            const after = text.slice(nameEnd, nameEnd + 2);
            if (FEMALE_GENDER_TITLES.some(t => after.startsWith(t))) titleFemale += 1;
            else if (MALE_GENDER_TITLES.some(t => after.startsWith(t))) titleMale += 1;

            // 句子内提及：按最长名匹配（避免「菩提老祖」被拆成「菩提」+「老祖」）
            master.lastIndex = 0;
            const mentions: Array<{ pos: number; ci: string }> = [];
            let mm: RegExpExecArray | null;
            while ((mm = master.exec(sentence)) !== null) {
                mentions.push({ pos: mm.index, ci: mm[0] });
            }
            if (mentions.length === 0) continue;
            const distinct = new Set(mentions.map(x => x.ci));
            const firstMention = mentions[0];
            const firstPos = sentence.indexOf(name);

            for (let p = 0; p < sentence.length; p += 1) {
                const ch = sentence[p];
                if (ch !== '他' && ch !== '她') continue;
                const next = sentence[p + 1] ?? '';
                const prev = sentence[p - 1] ?? '';
                if (PRONOUN_EXCLUDE_NEXT.includes(next) || prev === PRONOUN_EXCLUDE_PREV) continue;
                if (p < firstPos) continue;
                const owned = distinct.size === 1 || (p >= firstMention.pos && firstMention.ci === name);
                if (!owned) continue;
                if (ch === '他') maleScore += 1;
                else femaleScore += 1;
            }
        }

        const m = maleScore + titleMale * 3;
        const f = femaleScore + titleFemale * 3;
        if (m < 3 && f < 3) return 'unknown';
        if (f >= 3 && f >= m * 1.15) return 'female';
        if (m >= 3 && m > f * 1.3) return 'male';
        return 'unknown';
    }

    /**
     * 用全文高频串 + 言语/动作邻接发现「姓氏表 / 对话正则漏掉」的角色名（AR77 缺陷 304）。
     *
     * ## 为什么需要
     *
     * `SURNAMES` 是 116 个常见姓氏的静态表，不含「纪 / 九 / 菩 / 木 / 少 / 殿」等字；
     * 分段统计时 Worker 没有 LLM，`appendMinedNameCandidates` 直接 return。
     * 结果《莽荒纪》里的主角「纪宁」在某些段里根本进不了候选池，
     * 而 女娲 / 九尘 / 三清 / 后羿 / 刑天 / 应龙 等全书高频角色完全消失。
     *
     * ## 判据（无姓氏表、无人物名单）
     *
     * 1. `mineFrequentStrings(全文)` 取高频 2–4 字中文串（只说明「反复出现」）；
     * 2. 言语/动作动词邻接：候选紧挨在「说/道/问/答/传音/点头/看着…」前
     *    （最典型的角色主语位置）；句首 + 谓词边界额外加分；
     * 3. 过滤：不合法名字（`isPlausibleName`）、已在角色表、是现有名字的
     *    子串/超串（避免「白袍」与「白袍老者」重复进入）；
     * 4. 人工上限只用于**控制一次 LLM 送审的规模**，候选判定本身仍交给 LLM
     *    （这些候选会和原有名单一起走 `verifyCharactersWithLLM`）。
     *
     * @param text - 全文
     * @param characters - 已有角色表（用于去重/包含过滤）
     * @param limit - 最多返回多少个新候选
     * @returns 新发现的候选角色（带全文统计基础字段）
     */
    discoverMissingCharactersFromFullText(
        text: string,
        characters: Character[],
        limit: number = 250,
    ): Character[] {
        if (!text || text.length < 200) return [];
        const existing = new Set<string>();
        for (const c of characters) {
            if (c.name) existing.add(c.name);
            for (const a of c.aliases ?? []) if (a) existing.add(a);
        }
        const existingArr = Array.from(existing).filter(n => n.length >= 2);
        // AR77 缺陷 321：保留「切片」候选（keepSlices）。旧实现先跑 dropSlicedStrings，
        // 1.5 倍频次门槛把「万神道君 / 魔手道祖 / 应龙道祖 / 三寿道人 / 三清道人」
        // 这类「短名 + 称谓」的完整人名当切片删掉，只剩短片段「万神 / 魔手 / 应龙」，
        // 于是补发现把片段当新角色送审（实测 172 人里 6 个片段假名）。
        // 完整名必须参与最长匹配，才能让 LLM 在同批对照里拒掉片段、接受完整名。
        // 321：候选池上限 3000 会把频次靠后的完整名（万神道君 169 次 / 魔手道祖 197 次，
        // 排名 >3000）直接截掉——保留切片后词池约 5800 条，上限必须放到 6000。
        const mined = mineFrequentStrings(text, { maxCandidates: 6000, keepSlices: true });
        const pool = new Set<string>();
        const aliasRelated = new Set<string>();
        // AR77 缺陷 338：旧的「双向包含过滤」（任一方向包含即排除）会把
        // 「包含已存在短名的完整名」也排掉——只要短名「万神」在名单，
        // 「万神道君」（169 次）就永远进不了补发现池；「绯雪城主」在名单时
        // 「绯雪」（595 次）也同样进不来。于是别名组的一方缺席，336 主名规则
        // 只能在组内单方生效，主名回落到短名。
        // 但也不能把放宽后的候选混进主池排序——实测 2026-12-24 一轮
        // aliasRelated 前置把 top-400 挤满短片段/超串（师姐/魔君/帝皇/二步道君…），
        // 把上一轮正常的 刑天/翼蛇/高冠侍者 等 16 个真角色挤出送审窗口。
        // 所以分两路：
        // - 主池（pool）：与旧规则完全一致（不含任何存在名包含/被包含关系）；
        // - 别名候选（aliasRelated）：单独收集、**不占 limit**，排在主池之后追加。
        const countOccurrences = (s: string): number => {
            let n = 0;
            let i = 0;
            while ((i = text.indexOf(s, i)) !== -1) { n += 1; i += s.length; }
            return n;
        };
        const existingCount = new Map<string, number>();
        for (const e of existingArr) existingCount.set(e, countOccurrences(e));
        const standaloneOf = (w: string, longers: string[]): number => {
            let n = 0;
            let i = 0;
            while ((i = text.indexOf(w, i)) !== -1) {
                const covered = longers.some(e => {
                    const off = e.indexOf(w);
                    return off >= 0 && i - off >= 0 && text.startsWith(e, i - off);
                });
                if (!covered) n += 1;
                i += w.length;
            }
            return n;
        };
        for (const item of mined) {
            const w = item.word;
            // AR77 缺陷 348：西式译名（克莱恩.莫雷蒂）含分隔符 → 长度可达 8–9，
            // 放行到 10；纯中文名仍卡 2–4。
            if (w.length < 2 || w.length > 10) continue;
            if (w.length > 4 && !/[.·．•]/.test(w)) continue;
            if (existing.has(w)) continue;
            if (!this.isPlausibleName(w)) continue;
            const longerExisting = existingArr.filter(e => e.includes(w));
            if (longerExisting.length > 0) {
                // w 是更长已有名的子串：要求独立出现 ≥5 才入别名候选
                if (standaloneOf(w, longerExisting) < 5) continue;
                aliasRelated.add(w);
                continue;
            }
            const shorterExisting = existingArr.filter(e => w.includes(e));
            if (shorterExisting.length > 0) {
                const base = shorterExisting.reduce((best, e) =>
                    (existingCount.get(e) ?? 0) > (existingCount.get(best) ?? 0) ? e : best, shorterExisting[0]);
                const baseCount = existingCount.get(base) ?? 0;
                if (baseCount <= 0 || item.count < Math.max(5, Math.ceil(baseCount * 0.3))) continue;
                aliasRelated.add(w);
                continue;
            }
            pool.add(w);
        }
        // AR77 缺陷 343：mined 只收 ≥minCount（5M 字书 ≈129 次）的高频串；
        // 「短名 + 称谓」的低频完整名（东林宗主 31、金钟老祖 28、白邬祖神 21、陆吾真神 19）
        // 永远进不了 mined → 名单里只留下半截短名（林宗主 31 / 金钟 90 / 白邬 43 / 陆吾 41），
        // 完整称呼从名单消失。
        // 对每个现有中低频短名（5–500 次、≤3 字）做 1–2 字前后扩展扫描：扩展词频次
        // ≥ max(5, ceil(短名数×0.3)) 且不在 existing/mined 中 → 收进 aliasRelated
        // （与 338 同路：不占 limit、追加在主池之后；是不是角色仍由 LLM 判）。
        const CJK_NAME = /^[\u4e00-\u9fa5]+$/;
        for (const e of existingArr) {
            const ec = existingCount.get(e) ?? 0;
            if (ec < 5 || ec > 500 || e.length > 3) continue;
            const ext = new Map<string, number>();
            let i = 0;
            while ((i = text.indexOf(e, i)) !== -1) {
                for (let pre = 0; pre <= 2; pre += 1) {
                    for (let suf = 0; suf <= 2; suf += 1) {
                        if (pre === 0 && suf === 0) continue;
                        const st = i - pre;
                        const en = i + e.length + suf;
                        if (st < 0 || en > text.length) continue;
                        const w = text.slice(st, en);
                        if (w.length <= e.length || w.length > 4 || !CJK_NAME.test(w)) continue;
                        if (existing.has(w)) continue;
                        ext.set(w, (ext.get(w) ?? 0) + 1);
                    }
                }
                i += e.length;
            }
            const minCount = Math.max(5, Math.ceil(ec * 0.3));
            for (const [w, c] of ext) {
                if (c < minCount) continue;
                if (pool.has(w) || aliasRelated.has(w)) continue;
                if (!this.isPlausibleName(w)) continue;
                aliasRelated.add(w);
            }
        }
        if (pool.size === 0 && aliasRelated.size === 0) return [];

        const SPEECH_VERBS = ['说', '道', '问', '答', '喊', '叫', '笑', '叹', '怒道', '冷笑', '低语', '喃喃', '轻声', '大声', '心想', '暗道', '暗想', '默念', '传音', '低喝', '沉声', '开口'];
        const ACTION_VERBS = ['点头', '摇头', '看着', '看向', '皱眉', '转身', '走来', '站起', '坐下', '抬头', '低头'];
        const score = new Map<string, number>();
        const inUniverse = (w: string): boolean => pool.has(w) || aliasRelated.has(w);
        const add = (w: string, v: number): void => {
            if (inUniverse(w)) score.set(w, (score.get(w) ?? 0) + v);
        };
        for (const v of SPEECH_VERBS) {
            let i = 0;
            while ((i = text.indexOf(v, i)) !== -1) {
                // 只对「说话动词 + 冒号/引号」的强归属给高分；裸动词仅给低分
                const after = text[i + v.length] ?? '';
                const strong = /[：:“"「『]/.test(after);
                for (let len = 2; len <= 4; len += 1) {
                    if (i - len >= 0) add(text.slice(i - len, i), strong ? 2 : 1);
                }
                i += v.length;
            }
        }
        for (const v of ACTION_VERBS) {
            let i = 0;
            while ((i = text.indexOf(v, i)) !== -1) {
                for (let len = 2; len <= 4; len += 1) {
                    if (i - len >= 0) add(text.slice(i - len, i), 0.5);
                }
                i += v.length;
            }
        }
        // 句首主语位置（须已被高频串池收录，避免引入未经验证的普通词）
        const SENT_BOUND = /[。！？；\n]/;
        for (let i = 0; i < text.length; i += 1) {
            if (i > 0 && !SENT_BOUND.test(text[i - 1])) continue;
            let j = i;
            while (j < text.length && /[\s“"「『‘'（(]/.test(text[j])) j += 1;
            for (let len = 2; len <= 4; len += 1) {
                const w = text.slice(j, j + len);
                if (!inUniverse(w)) continue;
                const after = text[j + len] ?? '';
                if (/[，,。！？；：、]/.test(after) || /[说问道答笑叹看听走站坐转点摇皱喝]/.test(after)) add(w, 1);
            }
        }
        // AR77 缺陷 348：西式译名（克莱恩.莫雷蒂）拿不到上面任何评分——说话/动作动词
        // 邻接、句首主语两个循环都只按 2–4 个纯汉字切片，永远截不到含分隔符的名字 →
        // score 恒为 0 → ranked 的 `v >= 1` 过滤把它整批丢掉。
        // 这里对「池内带分隔符的候选」单独按「全名出现 + 后接说话/动作动词」打分。
        for (const w of Array.from(new Set([...pool, ...aliasRelated]))) {
            if (!/[.·．•]/.test(w)) continue;
            let wScore = 0;
            let i = 0;
            while ((i = text.indexOf(w, i)) !== -1) {
                const after = text.slice(i + w.length, i + w.length + 2);
                if (SPEECH_VERBS.some(v => after.startsWith(v))) wScore += 2;
                else if (ACTION_VERBS.some(v => after.startsWith(v))) wScore += 0.5;
                else wScore += 0.2;
                i += w.length;
            }
            if (wScore > 0) score.set(w, (score.get(w) ?? 0) + wScore);
        }

        // AR77 缺陷 321：补发现子串假名（万神 / 魔手 / 三寿 / 三清 / 应龙）。
        //
        // 根因有三层：
        // 1. `dropSlicedStrings` 把「短名 + 称谓」的完整人名（万神道君 169 次、
        //    魔手道祖 197 次、三寿道人 188 次、三清道人 254 次）当切片删掉，
        //    候选池里只剩短片段；
        // 2. 完整名在叙述里很少紧跟说话动词，单靠「动词邻接」评分进不了前 200，
        //    于是送审名单里只有片段、没有完整名可对照 → LLM 把片段当新角色放行
        //    （实测 172 人名单里混入万神 / 魔手 / 溯风 / 应龙 / 叶真人 / 江仙人）；
        // 3. 片段与完整名如果都在同一批送审，LLM 按「相近候选」对照能正确区分
        //    （实测 万神 0.05 vs 万神道君 0.69、魔手 0.05 vs 魔手道祖 0.69）。
        //
        // 修法：保留切片候选（keepSlices）+ 两轮「主导扩展提升」——若某已得分
        // 短名的出现有 >= 50% 紧接同一个 1–2 字扩展成池内更长的词 E，则 E 继承
        // 短名分数（第二轮继续向上提升，万神 → 万神道 → 万神道君）。片段与完整名
        // 一起进入送审名单，由 LLM 的「相近候选」规则判片段 0.05、完整名通过。
        const scoreSnapshot = (): Array<[string, number]> => Array.from(score.entries());
        for (let round = 0; round < 2; round += 1) {
            const promoted: Array<[string, number]> = [];
            for (const [w, sc] of scoreSnapshot()) {
                if (w.length < 2 || w.length > 3) continue;
                let i = 0;
                let total = 0;
                const ext = new Map<string, number>();
                while ((i = text.indexOf(w, i)) !== -1) {
                    total += 1;
                    for (let len = 1; len <= 2; len += 1) {
                        const suf = text.slice(i + w.length, i + w.length + len);
                        if (suf.length === len && [...suf].every(ch => isChineseChar(ch))) {
                            const e = w + suf;
                            if (e.length <= 4 && inUniverse(e)) ext.set(e, (ext.get(e) ?? 0) + 1);
                        }
                        const ps = i - len;
                        if (ps >= 0) {
                            const pre = text.slice(ps, i);
                            if ([...pre].every(ch => isChineseChar(ch))) {
                                const e = pre + w;
                                if (e.length <= 4 && inUniverse(e)) ext.set(e, (ext.get(e) ?? 0) + 1);
                            }
                        }
                    }
                    i += w.length;
                }
                let bc = 0;
                const cands: string[] = [];
                for (const [e, c] of ext) {
                    if (c > bc) { bc = c; cands.length = 0; cands.push(e); } else if (c === bc) cands.push(e);
                }
                cands.sort((a, b) => b.length - a.length);
                const best = cands[0] ?? null;
                if (!best || total < 5 || bc / total < 0.5) continue;
                promoted.push([best, sc]);
            }
            for (const [e, sc] of promoted) {
                score.set(e, Math.max(score.get(e) ?? 0, sc));
            }
        }

        // AR77 缺陷 338：候选排序。
        // 主池（pool）按得分取 top `limit`；aliasRelated 单独按得分排序、**追加在
        // 主池之后且不占 limit 名额**（上限 2×limit 防极端膨胀）。这样既让
        // `万神道君`/`绯雪` 这类别名候选能进送审（旧规则它们被双向包含过滤直接
        // 排除在池外），又不会把 400 名额里的真角色（刑天/翼蛇 等）挤掉。
        const rankedMain = Array.from(score.entries())
            .filter(([w, v]) => v >= 1 && pool.has(w))
            .sort((a, b) => b[1] - a[1])
            .slice(0, limit);
        const rankedAlias = Array.from(score.entries())
            .filter(([w, v]) => v >= 1 && aliasRelated.has(w))
            .sort((a, b) => b[1] - a[1])
            .slice(0, limit);
        const ranked = rankedMain.concat(rankedAlias);

        const out: Character[] = [];
        const totalLength = Math.max(1, text.length);
        for (const [name] of ranked) {
            let count = 0;
            let first = -1;
            let last = -1;
            let idx = 0;
            while ((idx = text.indexOf(name, idx)) !== -1) {
                if (first < 0) first = idx;
                last = idx;
                count += 1;
                idx += name.length;
            }
            if (count < 5) continue;
            const dialogueCount = DIALOGUE_VERBS.reduce((acc, v) => {
                let c = 0;
                let p = 0;
                const pat = name + v;
                while ((p = text.indexOf(pat, p)) !== -1) { c += 1; p += pat.length; }
                return acc + c;
            }, 0);
            out.push({
                id: `discovered_${out.length}`,
                name,
                aliases: [],
                role: 'minor',
                gender: this.detectGender(text, name, Array.from(pool)),
                personality: [],
                abilities: [],
                firstAppearance: first >= 0 ? this.clamp01(first / totalLength) : 0,
                lastAppearance: last >= 0 ? this.clamp01(last / totalLength) : 1,
                appearanceCount: count,
                mentionCount: count,
                dialogueCount,
                perspectiveCount: 0,
                keyEventCount: 0,
                growthStages: [],
                relationships: [],
            });
        }
        return out;
    }

    /**
     * 命中是否落在该角色已排除的复合词内部（AR77 缺陷 328）。
     *
     * @param c - 角色
     * @param text - 全文
     * @param index - 命中起点
     * @param matched - 命中的名字/别名
     * @returns 是否被复合词吞并
     */
    private isCompoundExcluded(c: Character, text: string, index: number, matched: string): boolean {
        const ex = c.compoundExclusions;
        if (!ex || ex.length === 0) return false;
        for (const w of ex) {
            const off = w.indexOf(matched);
            if (off < 0) continue;
            const st = index - off;
            if (st >= 0 && text.startsWith(w, st)) return true;
        }
        return false;
    }

    /**
     * 用全文重数角色的全部统计字段（AR77 缺陷 302）。
     *
     * ## 问题
     *
     * 分段路径每个段独立跑 `extractNameCandidates` + `countCharacterMentions`，
     * 候选池取决于段内姓氏正则/门槛，于是名字在部分段里根本没进候选：
     * 《莽荒纪》报告纪宁 26160 次（全文 43929）、菩提 155（1236）、
     * 纪一川 120（755）、罗睺 42（139）；`dialogueCount`/`perspectiveCount`/
     * `keyEventCount` 同样少计。reconcile 此前只重算 first/lastAppearance。
     *
     * ## 做法
     *
     * 用「全部角色名 + 别名」构造最长优先的主正则，单遍扫描全文：
     * - `appearanceCount` / `mentionCount`：匹配次数（别名不重复计）；
     * - `firstAppearance` / `lastAppearance`：首次/末次匹配位置；
     * - `dialogueCount`：名字后紧跟对话动词；
     * - `perspectiveCount`：名字后紧跟视角提示词；
     * - `keyEventCount`：剧情关键词 ±100 字窗口里出现过的角色（每窗口一次）。
     *
     * @param text - 全文
     * @param characters - 角色表（原地更新）
     */
    recountCharacterCountsFromFullText(text: string, characters: Character[]): void {
        if (!text || characters.length === 0) return;
        const totalLength = Math.max(1, text.length);
        const nameToChar = new Map<string, Character>();
        for (const c of characters) {
            for (const n of [c.name, ...(c.aliases ?? [])]) {
                if (!n || nameToChar.has(n)) continue;
                nameToChar.set(n, c);
            }
        }
        const names = Array.from(nameToChar.keys()).sort((a, b) => b.length - a.length);
        const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const master = new RegExp(names.map(escapeRe).join('|'), 'g');

        for (const c of characters) {
            c.appearanceCount = 0;
            c.mentionCount = 0;
            c.dialogueCount = 0;
            c.perspectiveCount = 0;
            c.keyEventCount = 0;
        }

        const firstPos = new Map<Character, number>();
        const lastPos = new Map<Character, number>();
        let m: RegExpExecArray | null;
        while ((m = master.exec(text)) !== null) {
            const c = nameToChar.get(m[0]);
            if (!c) continue;
            if (this.isCompoundExcluded(c, text, m.index, m[0])) continue;
            c.appearanceCount = (c.appearanceCount ?? 0) + 1;
            c.mentionCount = (c.mentionCount ?? 0) + 1;
            if (!firstPos.has(c)) firstPos.set(c, m.index);
            lastPos.set(c, m.index);
            const tail = text.slice(m.index + m[0].length, m.index + m[0].length + 4);
            if (DIALOGUE_VERBS.some(v => tail.startsWith(v))) {
                c.dialogueCount = (c.dialogueCount ?? 0) + 1;
            }
            if (PERSPECTIVE_MARKERS.some(v => tail.startsWith(v))) {
                c.perspectiveCount = (c.perspectiveCount ?? 0) + 1;
            }
        }
        for (const c of characters) {
            const f = firstPos.get(c);
            const l = lastPos.get(c);
            if (f !== undefined) c.firstAppearance = this.clamp01(f / totalLength);
            if (l !== undefined) c.lastAppearance = this.clamp01(l / totalLength);
        }

        // 关键事件：剧情关键词窗口（±100 字）内出现过的角色；每窗口只计一次
        const windowRadius = 100;
        for (const keyword of PLOT_EVENT_KEYWORDS) {
            let idx = 0;
            while ((idx = text.indexOf(keyword, idx)) !== -1) {
                const start = Math.max(0, idx - windowRadius);
                const end = Math.min(text.length, idx + keyword.length + windowRadius);
                const window = text.slice(start, end);
                master.lastIndex = 0;
                const seen = new Set<Character>();
                let mm: RegExpExecArray | null;
                while ((mm = master.exec(window)) !== null) {
                    const c = nameToChar.get(mm[0]);
                    if (c) seen.add(c);
                }
                for (const c of seen) c.keyEventCount = (c.keyEventCount ?? 0) + 1;
                idx += keyword.length;
            }
        }
    }

    /**
     * 收集角色名的「扩展复合词」候选（AR77 缺陷 328）。
     *
     * 对每个角色，统计其名字前后各多 1–2 字形成的词（如 应龙→应龙卫/应龙神山、
     * 刑天→刑天神/刑天阵、翼蛇→翼蛇湖），满足：
     * - 覆盖 ≥ 30% 该角色出现次数，且绝对次数 ≥ max(5, 10% 次数)；
     * - 不是已知角色名/别名，也不是任何已知名字的子串（避免把「菩提老祖」拆回「菩提」）；
     * - 不包含其他角色名；
     * - 长词吞并短词（「应龙卫的」被「应龙卫」覆盖时只留后者）。
     *
     * 纯统计只负责**列出候选**，是否属于本人交给 LLM（classifyCompoundWordsWithLLM）。
     *
     * @param text - 全文
     * @param characters - 角色表
     * @returns 候选列表（角色名、扩展词、次数、占比）
     */
    collectCompoundCandidates(
        text: string,
        characters: Character[],
    ): Array<{ character: string; word: string; count: number; total: number; share: number }> {
        if (!text || characters.length === 0) return [];
        const ownerByName = new Map<string, Character>();
        for (const c of characters) {
            for (const n of [c.name, ...(c.aliases ?? [])]) {
                if (!n || ownerByName.has(n)) continue;
                ownerByName.set(n, c);
            }
        }
        const allNames = Array.from(ownerByName.keys());
        const CJK_ONLY = /^[\u4e00-\u9fa5]+$/;
        const out: Array<{ character: string; word: string; count: number; total: number; share: number }> = [];
        for (const c of characters) {
            const name = c.name;
            if (!name || name.length < 2) continue;
            const positions: number[] = [];
            let idx = 0;
            while ((idx = text.indexOf(name, idx)) !== -1) { positions.push(idx); idx += name.length; }
            const total = positions.length;
            if (total < 5) continue;
            const ext = new Map<string, number>();
            for (const pos of positions) {
                for (let pre = 0; pre <= 2; pre += 1) {
                    for (let suf = 0; suf <= 2; suf += 1) {
                        if (pre === 0 && suf === 0) continue;
                        const start = pos - pre;
                        const end = pos + name.length + suf;
                        if (start < 0 || end > text.length) continue;
                        const w = text.slice(start, end);
                        if (w.length <= name.length || w.length > 6 || !CJK_ONLY.test(w)) continue;
                        if (ownerByName.has(w)) continue;
                        if (allNames.some(n => n.includes(w))) continue;
                        if (allNames.some(n => n !== name && !(c.aliases ?? []).includes(n) && w.includes(n))) continue;
                        ext.set(w, (ext.get(w) ?? 0) + 1);
                    }
                }
            }
            const minCount = Math.max(5, Math.ceil(total * 0.1));
            let list = Array.from(ext.entries())
                .filter(([, n]) => n >= minCount && n >= total * 0.3)
                .map(([w, n]) => ({ w, n }));
            list = list.filter(e => !list.some(o =>
                o.w !== e.w && o.w.length > e.w.length
                && (o.w.startsWith(e.w) || o.w.endsWith(e.w))
                && o.n >= e.n * 0.4));
            list.sort((a, b) => b.n - a.n);
            for (const e of list.slice(0, 8)) {
                out.push({
                    character: name,
                    word: e.w,
                    count: e.n,
                    total,
                    share: Math.round((e.n / total) * 100) / 100,
                });
            }
        }
        return out;
    }

    /**
     * 应用 LLM 复合词归类结果（AR77 缺陷 328）。
     *
     * 判为 `sameReferent=false` 且置信度 ≥0.6 的词写入 `character.compoundExclusions`，
     * 后续 `recountCharacterCountsFromFullText` / 性别 / 关系重建会跳过这些词内部的命中。
     *
     * @param characters - 角色表（原地更新 compoundExclusions）
     * @param results - LLM 归类结果
     * @returns 写入的排除词数量
     */
    applyCompoundExclusions(
        characters: Character[],
        results: Array<{ character: string; word: string; sameReferent: boolean; confidence: number }>,
    ): number {
        const byName = new Map(characters.map(c => [c.name, c]));
        let applied = 0;
        for (const r of results) {
            if (r.sameReferent || r.confidence < 0.6) continue;
            const c = byName.get(r.character);
            if (!c || !r.word) continue;
            const next = new Set(c.compoundExclusions ?? []);
            if (next.has(r.word)) continue;
            next.add(r.word);
            c.compoundExclusions = Array.from(next).slice(0, 12);
            applied += 1;
        }
        return applied;
    }

    /**
     * 用 LLM 归类「角色名 + 扩展字」复合词并写入排除表（AR77 缺陷 328）。
     *
     * 流程：collectCompoundCandidates 列候选 → extractCandidateEvidence 取证据句
     * → enhancer.classifyCompoundWordsWithLLM 判定 → applyCompoundExclusions 写排除表。
     * 失败/无增强器时原样返回（不阻塞拆解）。
     *
     * @param text - 全文
     * @param characters - 角色表（原地更新 compoundExclusions）
     * @param enhancer - LLM 增强器
     * @returns 写入的排除词数量
     */
    async refineCompoundWordsWithLLM(
        text: string,
        characters: Character[],
        enhancer?: LLMEnhancer,
    ): Promise<number> {
        const llm = enhancer ?? this.llmEnhancer;
        if (!llm || typeof llm.classifyCompoundWordsWithLLM !== 'function' || characters.length === 0) return 0;
        try {
            const candidates = this.collectCompoundCandidates(text, characters);
            if (candidates.length === 0) return 0;
            const evidence = extractCandidateEvidence(
                text,
                candidates.map(c => c.word),
                { maxSnippets: 2, maxSnippetChars: 100 },
            );
            const evByWord = new Map(evidence.map(e => [e.name, e.snippets]));
            const results = await llm.classifyCompoundWordsWithLLM(
                candidates.map(c => ({
                    character: c.character,
                    word: c.word,
                    count: c.count,
                    total: c.total,
                    snippets: evByWord.get(c.word) ?? [],
                })),
            );
            const applied = this.applyCompoundExclusions(characters, results);
            if (applied > 0) {
                const excluded = results
                    .filter(r => !r.sameReferent && r.confidence >= 0.6)
                    .slice(0, 12)
                    .map(r => `${r.character}⊃${r.word}(${r.kind || '复合词'})`);
                log.warn(
                    `[CharacterDeconstructor] 复合词归类：${candidates.length} 个候选，排除 ${applied} 个`
                    + `（${excluded.join('、')}）`,
                );
            } else if (candidates.length > 0) {
                log.info(`[CharacterDeconstructor] 复合词归类：${candidates.length} 个候选，无排除`);
            }
            return applied;
        } catch (e) {
            log.warn('[CharacterDeconstructor] 复合词归类失败，保留原计数:', e);
            return 0;
        }
    }

    /**
     * 用全文重判角色性别（AR77 缺陷 303）。
     *
     * 与 `recountCharacterCountsFromFullText` 配套：以整张角色表（含别名）做
     * 主正则，句子级归属代词、统计名字后的称谓、名字本身性别词尾，一次性重判。
     *
     * @param text - 全文
     * @param characters - 角色表（原地更新 gender）
     */
    recomputeGendersFromFullText(text: string, characters: Character[]): void {
        if (!text || characters.length === 0) return;
        const ownerByName = new Map<string, Character>();
        for (const c of characters) {
            for (const n of [c.name, ...(c.aliases ?? [])]) {
                if (!n || ownerByName.has(n)) continue;
                ownerByName.set(n, c);
            }
        }
        const names = Array.from(ownerByName.keys()).sort((a, b) => b.length - a.length);
        const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const master = new RegExp(names.map(escapeRe).join('|'), 'g');

        const male = new Map<Character, number>();
        const female = new Map<Character, number>();
        const titleM = new Map<Character, number>();
        const titleF = new Map<Character, number>();
        const bump = (map: Map<Character, number>, c: Character, by = 1): void => {
            map.set(c, (map.get(c) ?? 0) + by);
        };

        // 1) 名字后紧跟称谓
        master.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = master.exec(text)) !== null) {
            const c = ownerByName.get(m[0])!;
            const after = text.slice(m.index + m[0].length, m.index + m[0].length + 2);
            if (FEMALE_GENDER_TITLES.some(t => after.startsWith(t))) bump(titleF, c);
            else if (MALE_GENDER_TITLES.some(t => after.startsWith(t))) bump(titleM, c);
        }

        // 2) 句子级代词归属（单名句归该名；多名句归句首主语）
        // AR77 缺陷 329：句界改引号感知——`“我来了。”纪宁点头。` 里「我」在引号内
        // 不是性别线索，归属语「纪宁点头」才是同一句的主语。
        for (const span of splitSentenceSpans(text)) {
            const sentence = text.slice(span.start, span.end);
            if (!sentence.includes('他') && !sentence.includes('她')) continue;
            master.lastIndex = 0;
            const mentions: Array<{ pos: number; end: number; c: Character }> = [];
            let mm: RegExpExecArray | null;
            while ((mm = master.exec(sentence)) !== null) {
                const c = ownerByName.get(mm[0]);
                if (!c) continue;
                // AR77 缺陷 328：复合词（应龙卫/刑天神/翼蛇湖）里的名字不算该角色的提及
                if (this.isCompoundExcluded(c, sentence, mm.index, mm[0])) continue;
                mentions.push({ pos: mm.index, end: mm.index + mm[0].length, c });
            }
            if (mentions.length === 0) continue;
            const distinct = new Set(mentions.map(x => x.c));
            const first = mentions[0];
            for (let p = 0; p < sentence.length; p += 1) {
                const ch = sentence[p];
                if (ch !== '他' && ch !== '她') continue;
                const next = sentence[p + 1] ?? '';
                const prev = sentence[p - 1] ?? '';
                if (PRONOUN_EXCLUDE_NEXT.includes(next) || prev === PRONOUN_EXCLUDE_PREV) continue;
                if (p < first.pos) continue;
                const owner = distinct.size === 1 ? mentions[0].c : (p >= first.end ? first.c : undefined);
                if (!owner) continue;
                if (ch === '他') bump(male, owner);
                else bump(female, owner);
            }
        }

        for (const c of characters) {
            if (FEMALE_NAME_SUFFIX.test(c.name)) { c.gender = 'female'; continue; }
            if (MALE_NAME_SUFFIX.test(c.name)) { c.gender = 'male'; continue; }
            const mScore = (male.get(c) ?? 0) + (titleM.get(c) ?? 0) * 3;
            const fScore = (female.get(c) ?? 0) + (titleF.get(c) ?? 0) * 3;
            if (mScore < 3 && fScore < 3) { c.gender = 'unknown'; continue; }
            if (fScore >= 3 && fScore >= mScore * 1.15) c.gender = 'female';
            else if (mScore >= 3 && mScore > fScore * 1.3) c.gender = 'male';
            else c.gender = 'unknown';
        }
    }

    private findAliases(text: string, name: string): string[] {
        const aliases: string[] = [];
        // AR77 缺陷 294：旧正则没有句界限制（`.*?` 可跨句、跨引号），
        // 于是「“想走？”一直和巴蛇近身厮杀的纪宁当即一声大吼」被 `“[^”]+”.*?即${name}`
        // 匹配成「纪宁」的别名「想走？」（同理「什么?」「不对。」「呼。」）。
        // 「即」模式更是匹配了「纪宁当即」里的「即」——根本不是「A 即 B」。
        //
        // 收紧：
        //   1) 引号模式改为「X，即/即是 NAME」：引号后必须紧跟句读+即（词界），不跨句；
        //   2) 所有模式都限定在**同句**内（不跨句末标点）；
        //   3) 别名必须全部是 2–6 个汉字（标点/对白片段一律不收）。
        const sameSentence = '[^。！？；\n]';
        const aliasPatterns = [
            new RegExp(`(${name})[，,]${sameSentence}{0,20}?又名[“"]([^"”\\n]+)[”"]`, 'g'),
            new RegExp(`(${name})[，,]${sameSentence}{0,20}?又称[“"]([^"”\\n]+)[”"]`, 'g'),
            // 仅「X，即NAME」或「X即是NAME」（「即」前必须是句读/引号，排除「当即」「随即」）
            new RegExp(`[“"]([^"”\\n]+)[”"][，,]?\\s*(?:即|即是)[，,]?${name}`, 'g'),
            new RegExp(`${name}${sameSentence}{0,12}?外号[叫]?[“"]([^"”\\n]+)[”"]`, 'g')
        ];
        const isAliasName = (a: string): boolean =>
            a.length >= 2 && a.length <= 6 && [...a].every(ch => isChineseChar(ch));

        for (const pattern of aliasPatterns) {
            let match;
            while ((match = pattern.exec(text)) !== null) {
                const alias = (match[2] || match[1] || '').trim();
                if (alias && alias !== name && !aliases.includes(alias) && isAliasName(alias)) {
                    aliases.push(alias);
                }
            }
        }

        return aliases.slice(0, 5);
    }

    private mergeDuplicateCharacters(characters: Character[], text: string): Character[] {
        if (characters.length <= 1) return characters;

        const parent = new Map<string, string>();
        const find = (name: string): string => {
            if (!parent.has(name)) parent.set(name, name);
            if (parent.get(name) !== name) {
                parent.set(name, find(parent.get(name)!));
            }
            return parent.get(name)!;
        };
        const union = (nameA: string, nameB: string) => {
            const rootA = find(nameA);
            const rootB = find(nameB);
            if (rootA !== rootB) {
                const charA = characters.find(c => c.name === rootA);
                const charB = characters.find(c => c.name === rootB);
                if (charA && charB) {
                    // AR77 缺陷 239：主名优先选「更完整」的那个，而不是只看出现次数。
                    //
                    // 实测：「万魔之」(313 次) 与「万魔之主」(311 次) 被正确判为同一角色，
                    // 但旧逻辑按 mentionCount 选主名 → 报告标题写成「万魔之」，
                    // 把真名「万魔之主」降级成别名。
                    //
                    // 判据：若一个名字是另一个的扩展（前缀或后缀相同且更长），
                    // 且出现次数差距不大（>= 对方 80%），说明短名是长名的截断，
                    // 主名应选长名。否则仍按出现次数。
                    //
                    // 必须同时看前缀与后缀：「万魔之」→「万魔之主」是前缀扩展，
                    // 「百微」→「北山百微」是后缀扩展（姓+名 被截成名）。
                    const shorter = charA.name.length <= charB.name.length ? charA : charB;
                    const longer = charA.name.length > charB.name.length ? charA : charB;
                    const isExtension = (
                        longer.name.startsWith(shorter.name) || longer.name.endsWith(shorter.name)
                    ) && longer.mentionCount >= shorter.mentionCount * 0.8;
                    const keepA = isExtension
                        ? longer === charA
                        : charA.mentionCount >= charB.mentionCount;
                    if (keepA) {
                        parent.set(rootB, rootA);
                    } else {
                        parent.set(rootA, rootB);
                    }
                }
            }
        };

        const nameToChar = new Map(characters.map(c => [c.name, c]));
        for (const char of characters) {
            find(char.name);
        }

        // AR77 缺陷 254：**模糊包含关系不再直接合并**，判定交给 LLM。
        //
        // 5 轮规则修补（缺陷 169 → 243 → 244 → 245 → 250）仍然漏：
        //   - `isSameCharacter('余薇','余薇师')` = true（「余薇师」是「余薇师姐」的截断）
        //   - `isSameCharacter('纪宁','纪宁急')` = true
        //   - `isSameCharacter('夏皇','夏皇之')` = true
        // 这些碎片一旦被合并，char.name 就被写进 aliases（缺陷 251），
        // 报告里于是出现「余薇师、余薇等、余薇转、余薇一…」这种别名列表。
        //
        // 同批真实 LLM 调用却判得很准：只把「余薇师」判 samePerson=true
        //（原文确实是「余薇师姐」的省略），其余碎片全部 false。
        //
        // 所以：包含关系的判定交给 `LLMEnhancer.verifyAliasPairs`
        //（analyze / verifyCombinedCharacters 各调用一次）。
        // 这里只合并「显式别名句式」——findAliases 匹配到的 又名/又称/外号，
        // 那是文本里明确写出来的，不需要再判。
        //
        // 注：isSameCharacter 不再参与合并决策（见上）。保留它是为了
        // 单测能直接验证「规则判据会误判哪些对」——那些用例就是缺陷 251/254 的证据。

        for (const char of characters) {
            const aliases = this.findAliases(text, char.name);
            for (const alias of aliases) {
                if (nameToChar.has(alias)) {
                    union(char.name, alias);
                }
            }
        }

        const mergedMap = new Map<string, Character>();
        for (const char of characters) {
            const rootName = find(char.name);
            if (!mergedMap.has(rootName)) {
                // AR77 缺陷 240：主名对应的角色对象必须是 `char.name === rootName` 的那个，
                // 不能拿「先遍历到的成员」当主。
                //
                // 旧实现 `mergedMap.set(rootName, { ...char })` 里 char 是遍历顺序上
                // 第一个成员——「万魔之」排在「万魔之主」前面时，rootName 虽是
                // 「万魔之主」，主对象却是万魔之的 `name: '万魔之'`，
                // 报告标题于是写成「万魔之」，真名被降级成别名。
                //
                // 修法：用 rootName 对应角色（`nameToChar`）作为主对象；
                // 若它不在本次 characters 里（理论上不会），退回 char。
                const preferred = nameToChar.get(rootName) ?? char;
                // AR77 缺陷 251：合并时**不再**把被并成员的名字写进 aliases。
                //
                // 旧实现无条件写入：「余薇师/余薇等/余薇转/余薇一/余薇前/余薇已/
                // 余薇和/余薇魂/余薇正」这类「名字 + 单字虚词」的碎片全进了别名，
                // 再被 slice(0, 10) 一截，真别名反而被挤掉。
                //
                // 实测（真实 LLM 调用）：这些碎片单独送审时全部判 0.05；
                // 同一批走 verifyAliasPairs 时也全部判 samePerson=false
                //（只把「余薇师」判 true，因为原文是「余薇师姐」的省略）。
                //
                // 现在 aliases 只保留：
                //   - 主名自己的 aliases（来自 findAliases 的显式句式，如「又名/又称」）
                //   - LLM 在 verifyAliasPairs 里确认的同人短名（见下方别名归并流程）
                const initialAliases = [...preferred.aliases];
                mergedMap.set(rootName, { ...preferred, aliases: initialAliases });
            } else {
                const merged = mergedMap.get(rootName)!;
                // 同上：只累加各自 findAliases 找到的**显式别名**，不把 char.name 塞进去。
                merged.aliases = Array.from(new Set([...merged.aliases, ...char.aliases]))
                    .filter(a => a !== merged.name)
                    .slice(0, 10);
                merged.mentionCount = Math.max(merged.mentionCount, char.mentionCount);
                merged.appearanceCount = Math.max(merged.appearanceCount, char.appearanceCount);
                merged.firstAppearance = Math.min(merged.firstAppearance, char.firstAppearance);
                merged.lastAppearance = Math.max(merged.lastAppearance, char.lastAppearance);
                merged.personality = Array.from(new Set([...merged.personality, ...char.personality])).slice(0, 8);
                merged.abilities = Array.from(new Set([...merged.abilities, ...char.abilities])).slice(0, 10);
                // AR77 缺陷 253：protagonist 不能「传染」。
                //
                // 旧实现「任一成员是 protagonist → 合并结果就是 protagonist」，
                // 而分段拆解时**每段**都有一个 `charIndex === 0` 的主角
                //（buildCharacters 里 `if (charIndex === 0) role = 'protagonist'`）。
                // combine 之后 117 个角色里 90 个都是「主角」——这正是实测结果。
                //
                // 修法：合并阶段**不判定主角**，只保留「曾经是主角」这一事实
                // 的传递性交给下游 `recomputeRolesFromGlobalStats`（它按全局
                // 得分选出唯一主角）。这里仅把 antagonist/deuteragonist 这类
                // 语义角色做并集，protagonist 一律降级为 deuteragonist 占位，
                // 由全局重算决定谁是唯一主角。
                if (char.role === 'protagonist') {
                    if (merged.role !== 'protagonist') merged.role = 'deuteragonist';
                } else if (char.role === 'antagonist' && merged.role !== 'protagonist') merged.role = 'antagonist';
                else if (char.role === 'deuteragonist' && merged.role !== 'protagonist' && merged.role !== 'antagonist') merged.role = 'deuteragonist';
                if (!merged.gender || merged.gender === 'unknown') {
                    merged.gender = char.gender;
                }
                if (!merged.appearance && char.appearance) {
                    merged.appearance = char.appearance;
                }
                if (!merged.background && char.background) {
                    merged.background = char.background;
                }
                merged.growthStages = [...merged.growthStages, ...char.growthStages]
                    .sort((a, b) => a.position - b.position)
                    .slice(0, 15);
            }
        }

        return Array.from(mergedMap.values()).sort((a, b) => b.mentionCount - a.mentionCount);
    }

    private isSameCharacter(nameA: string, nameB: string, text: string): boolean {
        if (nameA === nameB) return true;
        if (nameA.includes(nameB) || nameB.includes(nameA)) {
            const shorter = nameA.length <= nameB.length ? nameA : nameB;
            const longer = nameA.length > nameB.length ? nameA : nameB;
            if (longer.startsWith(shorter) || longer.endsWith(shorter)) {
                const minLen = Math.min(nameA.length, nameB.length);
                // AR77 缺陷 169（真实输出发现）：前缀/后缀相同 ≠ 同一个人。
                //
                // 旧实现只要 `minLen >= 2` 就判同人，于是「纪宁」与「纪宁连」
                // （切片）被判为同一角色，合并时把 `纪宁连`、`纪宁点头`、`纪宁急切`
                // 等几十个切片段当成纪宁的别名写进报告。
                //
                // 收紧判据：包含关系成立时，还要求**短名是多字完整姓名**
                // （至少 2 字且长名只比短名多 1 字，即「纪宁」vs「纪宁儿」这种
                // 一字之差才可能是简称/尊称）。多出 2 字以上通常是切片。
                //
                // AR77 缺陷 169 续：即便只差 1 字，「纪宁连」「纪宁喝」这类
                // 「名字 + 动词/助词」的切片段仍会被判同人。所以再加一道
                // **独立出现校验**：真正的别名（外号/尊称）会在文中独立作为
                // 指代出现；切片只出现在主名紧邻处。
                // AR77 缺陷 243：后缀匹配时允许差 2 字（姓+名 vs 名）。
                //
                // 「北山百微」与「百微」是同一角色（前者=姓+名，后者只提名），
                // 但长度差 2，被缺陷 169 的「只差 1 字」约束挡住，两块各自成条。
                // 实测该约束只对后缀匹配放宽是安全的：全文里满足
                // 「endsWith 且差 2 字」的候选对只有这一组。
                const isSuffixExtension = longer.endsWith(shorter);
                const diffLen = longer.length - shorter.length;
                const diffAllowed = diffLen === 1 || (isSuffixExtension && diffLen === 2);
                if (minLen >= 2 && diffAllowed) {
                    const extraChar = isSuffixExtension
                        ? longer.slice(0, diffLen)
                        : longer.slice(shorter.length);
                    // 多出的字若是动词/助词/方位词，几乎必然是切片
                    if (VERB_PREFIX_CHARS.has(extraChar) || VERB_SUFFIX_CHARS.has(extraChar)) {
                        return false;
                    }
                    // 独立出现校验（关键判据）：真别名会在文中**独立**作为指代出现，
                    // 切片只出现在主名紧邻处。这里统计「长名出现时前一个字不是短名
                    // 末字」的次数占比——切片几乎为 0，真别名显著大于 0。
                    if (!this.appearsIndependently(text, shorter, longer)) {
                        return false;
                    }
                    return true;
                }
            }
        }

        const surnameA = nameA[0];
        const surnameB = nameB[0];
        if (surnameA === surnameB && nameA.length >= 2 && nameB.length >= 2) {
            const cooc = this.calculateSimpleCooccurrence(text, nameA, nameB);
            if (cooc > 0.5) {
                return false;
            }
        }

        const aliasPatterns = [
            new RegExp(`${nameA}[，,].*?又名[“"]${nameB}[”"]`, 'g'),
            new RegExp(`${nameB}[，,].*?又名[“"]${nameA}[”"]`, 'g'),
            new RegExp(`${nameA}[，,].*?又称[“"]${nameB}[”"]`, 'g'),
            new RegExp(`${nameB}[，,].*?又称[“"]${nameA}[”"]`, 'g'),
            new RegExp(`[“"]${nameB}[”"].*?即[是]?[，,]?${nameA}`, 'g'),
            new RegExp(`[“"]${nameA}[”"].*?即[是]?[，,]?${nameB}`, 'g'),
        ];
        for (const pattern of aliasPatterns) {
            if (pattern.test(text)) {
                return true;
            }
        }

        // AR77 缺陷 169：相似度判据同样要收紧。
        // 「纪宁」与「纪宁连」的字符相似度是 2/3 ≈ 0.67，旧阈值 0.6 会命中；
        // 再叠加「共现 < 0.1」的条件就判成同一个人 —— 这是切片被吞进别名的第二条路径。
        // 提到 0.85：只有「纪宁」vs「纪宁儿」（差 1 字）这类才够格。
        // 真正的别名（外号/尊称）应走上面的显式句式正则，不靠字符相似度猜。
        const similarity = this.calculateNameSimilarity(nameA, nameB);
        if (similarity >= 0.85) {
            const cooc = this.calculateSimpleCooccurrence(text, nameA, nameB);
            if (cooc < 0.1) {
                return true;
            }
        }

        return false;
    }

    private calculateNameSimilarity(nameA: string, nameB: string): number {
        if (nameA === nameB) return 1;
        const setA = new Set(nameA.split(''));
        const setB = new Set(nameB.split(''));
        let intersection = 0;
        for (const ch of setA) {
            if (setB.has(ch)) intersection++;
        }
        const union = setA.size + setB.size - intersection;
        const jaccard = union > 0 ? intersection / union : 0;
        // 仅对长度不同的名称启用语义补充，避免同长名字一字之差被误合并
        const semantic = nameA.length === nameB.length
            ? 0
            : SemanticAnalyzer.semanticSimilarity(nameA, nameB);
        return Math.max(jaccard, semantic);
    }

    private calculateSimpleCooccurrence(text: string, nameA: string, nameB: string): number {
        const windowSize = 200;
        let coocCount = 0;
        let totalA = 0;
        let idx = 0;
        while ((idx = text.indexOf(nameA, idx)) !== -1) {
            totalA++;
            const start = Math.max(0, idx - windowSize);
            const end = Math.min(text.length, idx + nameA.length + windowSize);
            const window = text.substring(start, end);
            if (window.includes(nameB)) {
                coocCount++;
            }
            idx += nameA.length;
        }
        return totalA > 0 ? coocCount / totalA : 0;
    }

    private extractGrowthStages(text: string, name: string, totalLength: number): Array<{ position: number; description: string }> {
        const stages: Array<{ position: number; description: string }> = [];
        const contextWindow = 80;

        for (const keyword of this.growthKeywordSet) {
            let idx = 0;
            while ((idx = text.indexOf(keyword, idx)) !== -1) {
                const start = Math.max(0, idx - contextWindow);
                const end = Math.min(text.length, idx + keyword.length + contextWindow);
                const context = text.substring(start, end);

                if (context.includes(name)) {
                    // AR77 缺陷 310：同句必须含角色名（旧实现只验窗口）。
                    const sentence = this.extractOwnedSentence(context, keyword, name);
                    if (sentence) {
                        const position = idx / totalLength;
                        stages.push({
                            position: this.clamp01(position),
                            description: sentence
                        });
                    }
                }
                idx += keyword.length;
            }
        }

        // AR77 缺陷 318：同一句命中多个成长关键词会生成多条相同 description
        //（实测 549 条 growthStages 里 106 条重复），按句子去重。
        const seen = new Set<string>();
        const deduped = stages
            .sort((a, b) => a.position - b.position)
            .filter(s => {
                if (seen.has(s.description)) return false;
                seen.add(s.description);
                return true;
            });
        return deduped.slice(0, 10);
    }

    /**
     * 截断句子但**保留角色名**（AR77 缺陷 318）。
     *
     * 旧实现 `sentence.substring(0, 30) + '...'` 直接取前 30 字——名字出现在句首
     * 之后（如「《炼魔劫抄本》《血魔不灭体》…幸好纪宁来到这世界」）就会被切掉，
     * 实测 growthNodes 643 条里 117 条不含角色名。
     *
     * @param sentence - 原句
     * @param name - 角色名
     * @param maxLen - 最大长度（含省略号）
     * @returns 截断后的句子（尽量含角色名）
     */
    private clipSentenceKeepingName(sentence: string, name: string, maxLen: number = 30): string {
        if (sentence.length <= maxLen) return sentence;
        const nameIdx = sentence.indexOf(name);
        if (nameIdx === -1 || nameIdx + name.length <= maxLen - 3) {
            return sentence.substring(0, maxLen - 3) + '...';
        }
        // 名字落在截断窗口之后：以名字为中心开窗
        const budget = maxLen - 3 - name.length;
        const lead = Math.min(Math.max(0, Math.floor(budget / 2)), nameIdx);
        const start = Math.max(0, nameIdx - lead);
        const end = Math.min(sentence.length, start + budget + name.length);
        return sentence.substring(start, end) + '...';
    }

    private extractSentence(context: string, keyword: string): string {
        const keywordIdx = context.indexOf(keyword);
        if (keywordIdx === -1) return '';

        let start = keywordIdx;
        while (start > 0 && !/[。！？!?，,；;]/.test(context[start - 1])) {
            start--;
        }

        let end = keywordIdx + keyword.length;
        while (end < context.length && !/[。！？!?]/.test(context[end])) {
            end++;
        }
        if (end < context.length) end++;

        return context.substring(start, end).trim();
    }

    /**
     * 能力名是否可信（AR77 缺陷 301）。
     *
     * 纯句法校验：2–6 个汉字、不是常见词、不以虚词/数词/指示词开头、
     * 不含「的/了/是」等结构助词——把「一条道」「的是什么」「的感悟的」这类
     * 从动词后截出来的短语碎片挡掉。
     *
     * @param name - 候选能力名
     * @returns 是否可信
     */
    private isValidAbilityName(name: string): boolean {
        if (!name) return false;
        const a = name.trim();
        if (a.length < 2 || a.length > 6) return false;
        if (![...a].every(ch => isChineseChar(ch))) return false;
        if (COMMON_WORDS.has(a)) return false;
        // AR77 缺陷 311：数词/量词/指示词开头的不是能力名（「两条」「两条道」「哪些」）。
        if (/^[的了着过是在有和与就都也才则又很更最不没一这那他她它其些两几数多哪每各已曾将刚正用]/.test(a)) return false;
        if (/[的了着过是]/.test(a)) return false;
        if (/(什么|怎么|这样|那样|一些|等等|时候|东西)$/.test(a)) return false;
        // 元话语/形容词/泛指短语不是能力：「传说中」「已经圆满」「相似」「数个方面」
        // 「水府一切」「用衣袖」。
        if (/^(传说|听说|据说|已经|似乎|好像|仿佛|可能|大概|非常|十分|特别|比较)/.test(a)) return false;
        if (/(相似|相同|一样|不同|如此|这么|那么|如何|怎样|一切|所有|全部)$/.test(a)) return false;
        if (/(方面|种类|部分|东西|事情|时候)$/.test(a)) return false;
        return true;
    }

    private extractAbilityName(sentence: string, keyword: string): string {
        const keywordIdx = sentence.indexOf(keyword);
        if (keywordIdx === -1) return '';

        // 模式1: "XX才能" 只有当「才能」是**名词**（天赋/本领）时才提取（如「军事才能」）。
        //
        // AR77 缺陷 295：旧判据只排除「时间/副词字」前缀，把副词性「才+能」
        //（「纪宁才能维持冷静」「如此才能长久」「才能真正开始」）全当成了能力名——
        // 实测语料 97 条里 72 条能力含这类碎片（如「如此才能」「才能真正」「才能抵达」
        // 「纪宁才能」「元神道人才能」）。
        //
        // 判据（纯句法，无需词表）：名词性「才能」在句中作宾语/主语，后面接
        // **句读或停用结构**（「的军事才能。帝林……」/「才能，」「才能和/与」）；
        // 副词性「才能」后面必接动词（「才能做」「才能修」「才能维持」）。
        // 因此只有「才能」后面紧跟标点/空白/「和/与/及/等/的」时才算名词用法；
        // 或者前缀显式在 ABILITY_NOUN_PREFIXES 里（军事才能 这类已知名词搭配）。
        const talentRe = /([\u4e00-\u9fa5]{2,4})才能([\s\S]?)/g;
        let talentMatch: RegExpExecArray | null;
        while ((talentMatch = talentRe.exec(sentence)) !== null) {
            // 贪心取 2-4 字时可能把前文的「越的军事才能」一起吞进来；
            // 取最后一个结构助词/虚词之后的部分作为候选前缀。
            const prefix = talentMatch[1].replace(/^.*[的了着过和与及在是有就都也才这那]/u, '');
            const follower = talentMatch[2] || '';
            const candidate = prefix + '才能';
            const nounUsage = ABILITY_NOUN_PREFIXES.has(prefix)
                || follower === ''
                || /[。！？；，,、\s]/.test(follower)
                || /[和与及等的]/.test(follower);
            if (prefix.length >= 2 && nounUsage && candidate.length >= 3 && candidate.length <= 6) {
                if (ABILITY_NOUN_PREFIXES.has(prefix)) return candidate;
                if (!COMMON_WORDS.has(prefix) &&
                    !Array.from(prefix).some(ch => TIME_ADVERB_CHARS.has(ch))) {
                    return candidate;
                }
            }
        }

        // 模式2: "擅长XX" / "精通XX" / "掌握XX" - 提取后的 2-4 字
        //
        // AR77 缺陷 301：旧的 `(擅长|精通|掌握)([\u4e00-\u9fa5]{2,4})` 无边界，
        // 把「掌握一条道」切成「一条道」、「擅长的是身法」切成「的就是身」、
        // 「擅长短剑的杀手」切成「短剑的杀」、「擅长阵法的很少」切成「阵法的很」。
        // 实测 187 条角色能力里 32 条是这类碎片。
        //
        // 收紧：
        //  1) 匹配在**标点/虚词边界**处停止（非贪婪 + 前瞻）；
        //  2) 结果过 isValidAbilityName（首字不是虚词/数词、不含「的/了/是」等）。
        const skillMatch = sentence.match(
            /(?:擅长|精通|掌握)([\u4e00-\u9fa5]{2,4}?)(?=[，。！？；、\s的了着过者所]|$)/,
        );
        if (skillMatch && skillMatch[1] && this.isValidAbilityName(skillMatch[1])) {
            return skillMatch[1];
        }

        // 模式3: 引号包裹的能力名
        const quotedMatch = sentence.match(/[“"]([^"”]{2,8})[”"]/);
        if (quotedMatch && quotedMatch[1]) {
            return quotedMatch[1];
        }

        // 模式4: 关键词 + 后续 1-2 字组合（如"蛊惑"→"蛊惑人心"）
        // AR77 缺陷 295：模式词（能力/才能/擅长/精通/掌握）本身是元词，
        // 不能拿它去拼「才能+后续字」（否则副词性「才能长久」会被当成能力名）。
        if (!ABILITY_PATTERN_WORDS.has(keyword) && keywordIdx + keyword.length < sentence.length) {
            const afterKeyword = sentence.substring(keywordIdx + keyword.length);
            const nextMatch = afterKeyword.match(/^([\u4e00-\u9fa5]{1,2})/);
            if (nextMatch && nextMatch[1] && nextMatch[1].length >= 1) {
                const combined = keyword + nextMatch[1];
                if (!COMMON_WORDS.has(combined) && !COMMON_WORDS.has(nextMatch[1]) &&
                    combined.length >= 2 && combined.length <= 6) {
                    return combined;
                }
            }
        }

        // 模式5: 关键词本身（仅当不是模式词且长度 >= 2 时）
        if (keyword.length >= 2 && !ABILITY_PATTERN_WORDS.has(keyword)) {
            return keyword;
        }

        return '';
    }

    private calculateProtagonistScore(char: Character, text: string): number {
        let score = 0;

        score += char.mentionCount * 2;

        score += (1 - char.firstAppearance) * 50;

        const perspectivePatterns = [`${char.name}心想`, `${char.name}暗道`, `${char.name}暗想`, `${char.name}默念`, `${char.name}心中`];
        for (const pattern of perspectivePatterns) {
            let idx = 0;
            let count = 0;
            while ((idx = text.indexOf(pattern, idx)) !== -1) {
                count++;
                idx += pattern.length;
            }
            score += count * 5;
        }

        const paragraphs = text.split(/\r?\n\r?\n/);
        let titleMentionCount = 0;
        for (const p of paragraphs.slice(0, 20)) {
            const trimmed = p.trim();
            if (trimmed.length < 30 && trimmed.includes(char.name)) {
                titleMentionCount++;
            }
        }
        score += titleMentionCount * 10;

        return score;
    }

    private hasNegativeRelationWithMain(text: string, charName: string, mainName: string): boolean {
        // AR77 缺陷 262：角色名包含主角名时，反派判定必然误判。
        //
        // 真实数据（《莽荒纪》）：`白衣纪宁`(89 次) 是纪宁的一个形态，
        // 却被标成 `role: antagonist`。原因：`charName.includes(mainName)`，
        // 于是「白衣纪宁」的每一次出现都被算作「与主角共现」，
        // 而 150 字窗口里必然能找到某个负面词 → negativeRatio 轻松超过 0.3。
        //
        // 一个名字包含主角全名的人，本身就是主角的形态/化身/别称，
        // 不可能是主角的对立面。这类应该在别名归并里被合并掉；
        // 若还没合并，也必须按「非反派」处理。
        if (charName.includes(mainName) || mainName.includes(charName)) {
            return false;
        }

        // AR77 缺陷 299：旧实现取 ±150 字窗口，窗口里同时出现「角色名 + 主角名 + 任意
        // 负面词」就算一次敌对——实测 139 角色里 92 个命中（含余薇/夏皇/尉迟雪等盟友），
        // 整本书级别的窗口把无关句子里的「杀/灭」都算到两个人头上；而分段聚合后
        // 这一判定又被 role 全局重算覆盖，最终 139 角色 0 个 antagonist。
        //
        // 判据收紧为**同一句**：只统计「同一句里同时出现主角与角色名」的共现句；
        // 负面词与盟友词都只在同一句内判断；只认同句的多字负面词（单字「杀/击」
        // 误伤「击败过…」「攻击」等），并要求至少 2 次且占比 > 0.2。
        const SENTENCE_BOUND = /[。！？；\n]/;
        const negWords = NEGATIVE_RELATION_WORDS.filter(w => w.length >= 2);
        let negativeCount = 0;
        let coOccurrenceCount = 0;
        let idx = 0;

        while ((idx = text.indexOf(charName, idx)) !== -1) {
            let start = idx;
            while (start > 0 && !SENTENCE_BOUND.test(text[start - 1])) start -= 1;
            let end = idx + charName.length;
            while (end < text.length && !SENTENCE_BOUND.test(text[end])) end += 1;
            const sentence = text.slice(start, end);

            if (sentence.includes(mainName)) {
                coOccurrenceCount++;

                // 盟友判定前置检查：若同句存在盟友关系词，跳过 antagonist 判定
                const hasAllyRelation = ALLY_RELATION_WORDS.some(w => sentence.includes(w));
                if (hasAllyRelation) {
                    idx += charName.length;
                    continue;
                }

                for (const negWord of negWords) {
                    if (sentence.includes(negWord)) {
                        negativeCount++;
                        break;
                    }
                }
            }
            idx += charName.length;
        }

        const negativeRatio = coOccurrenceCount > 0 ? negativeCount / coOccurrenceCount : 0;
        return negativeCount >= 2 && negativeRatio > 0.2;
    }

    private determineMainCharacter(characters: Character[], text?: string): Character | undefined {
        if (characters.length === 0) return undefined;

        if (!text) {
            return characters[0];
        }

        let bestChar = characters[0];
        let bestScore = -Infinity;

        for (const char of characters) {
            const score = this.calculateProtagonistScore(char, text);
            if (score > bestScore) {
                bestScore = score;
                bestChar = char;
            }
        }

        return bestChar;
    }

    /**
     * 构建角色关系网。
     *
     * ## AR77 缺陷 171：关系类型改为 LLM 判定
     *
     * 规则版（`detectRelationType`：词与两名字紧邻）在真实书稿上把「父亲」
     * 从 12 条降到 2 条，但**并列句识别不出**：
     * `纪宁的父亲是纪一川，母亲是尉迟雪。` 里「母亲」与「纪宁」隔着逗号 → null。
     * 而中文关系表达无穷多（「乃其生父」「正是家母」「结拜兄弟」），
     * 规则表补不全——这是语义判断。
     *
     * ## 分工
     *
     * - **规则**筛出候选对（共现率 > 阈值，或规则命中关系词），避免 O(n²) 全量送检；
     * - **LLM** 判定候选对的具体关系（批量化，每批 {@link RELATION_BATCH_SIZE} 对）；
     * - LLM 不可用/失败时**降级到规则结果**，不阻塞拆解。
     *
     * @param text - 全文
     * @param characters - 角色列表
     * @param totalLength - 全文长度
     * @returns 关系列表
     */
    private async analyzeRelations(
        text: string,
        characters: Character[],
        totalLength: number
    ): Promise<CharacterRelation[]> {
        const relations: CharacterRelation[] = [];
        const relationSet = new Set<string>();

        if (characters.length < 2) return relations;

        // ── 第一遍：规则筛候选对 + 规则关系 ──
        type Candidate = {
            a: Character;
            b: Character;
            ruleRelation: string | null;
            /** 共现度（用于排序取 Top-N 送 LLM） */
            coOccurrenceScore: number;
            contexts: string[];
        };
        const candidates: Candidate[] = [];
        const coOccurrence = new Map<string, number>();

        for (let i = 0; i < characters.length; i++) {
            for (let j = i + 1; j < characters.length; j++) {
                const charA = characters[i];
                const charB = characters[j];

                const coOccurrenceScore = this.calculateCoOccurrence(text, charA.name, charB.name, totalLength);
                const ruleRelation = this.detectRelationType(text, charA.name, charB.name);
                coOccurrence.set(`${charA.id}_${charB.id}`, coOccurrenceScore);

                // 只把「值得判定」的对送去 LLM：明显共现（> 0.01）或规则已命中
                if (coOccurrenceScore > 0.01 || ruleRelation) {
                    candidates.push({
                        a: charA,
                        b: charB,
                        ruleRelation,
                        coOccurrenceScore,
                        contexts: this.collectPairContexts(text, charA.name, charB.name),
                    });
                }
            }
        }

        // ── 第二遍：LLM 判定（有增强器时） ──
        const llmRelations = new Map<number, { relation: string; confidence: number }>();
        // 2027-01-02 多信号准入（替代单点 0.3）：confidence × 0.6 + 共现/关系权重证据 × 0.25 + 一致性 × 0.15；
        // 硬下限 0.25、综合门槛 0.3（VERDICT_THRESHOLDS.relation）。
        if (this.llmEnhancer && candidates.length > 0) {
            try {
                // AR77 缺陷 230：按共现度排序，只把 Top-N 对送 LLM 判定。
                //
                // ## 为什么必须限制
                //
                // 旧实现把**全部**通过筛选的对送审。21 个角色 = 210 对，
                // 全部通过「共现 > 0.01 或规则命中」，按 RELATION_BATCH_SIZE=16
                // 需 14 批 —— 即使并发 4 批也要 4 波，实测 21 秒。
                //
                // ## 为什么 Top-N 就够
                //
                // 关系网的价值集中在**高频共现**的角色对（主角与主要配角）。
                // 共现度极低的配对（偶尔同段出现一次）判出来的「互动」关系
                // 对写作几乎没有价值，反而会稀释关系网的密度。
                //
                // AR77 缺陷 315/325：单段分析时最多也就几十个角色，但全文 merge 后候选
                // 可达数百对；上限 80 + 纯按 coOccurrence 排序会让主角的多数伙伴对
                // 进不了 LLM 分类。改为 500 覆盖全量。
                const MAX_LLM_RELATION_PAIRS = 500;
                const rankedPairs = candidates
                    .map((c, index) => ({ index, co: c.coOccurrenceScore }))
                    .sort((x, y) => y.co - x.co)
                    .slice(0, MAX_LLM_RELATION_PAIRS);
                const judged = await this.llmEnhancer.classifyRelationsWithLLM(
                    rankedPairs.map(r => ({
                        a: candidates[r.index].a.name,
                        b: candidates[r.index].b.name,
                        contexts: candidates[r.index].contexts,
                    })),
                );
                // 把「送审内的序号」映射回「candidates 的全局序号」
                for (const [topIndex, value] of judged) {
                    const globalIndex = rankedPairs[topIndex]?.index;
                    if (globalIndex !== undefined) llmRelations.set(globalIndex, value);
                }
                log.info(
                    `[CharacterDeconstructor] LLM 关系判定：送审 ${rankedPairs.length}/${candidates.length} 对`
                    + `（按共现度取 Top ${MAX_LLM_RELATION_PAIRS}），${judged.size} 对返回结果`,
                );
            } catch (e) {
                log.warn('[CharacterDeconstructor] LLM 关系判定失败，降级到规则结果:', e);
            }
        }

        // ── 第三遍：合并（LLM 优先，规则兜底） ──
        for (let index = 0; index < candidates.length; index++) {
            const cand = candidates[index];
            const llm = llmRelations.get(index);
            let relationType: string | null = cand.ruleRelation;
            if (llm) {
                const mentions = Math.round(Math.max(0, cand.coOccurrenceScore) * 100);
                const agrees = cand.ruleRelation
                    ? (cand.ruleRelation === llm.relation ? true : false)
                    : undefined;
                if (admitVerdict('relation', {
                    confidence: llm.confidence,
                    mentions,
                    snippets: 3,
                    ruleAgrees: agrees,
                }).admitted) {
                    relationType = llm.relation;
                }
            }

            const coOccurrenceScore = coOccurrence.get(`${cand.a.id}_${cand.b.id}`) ?? 0;
            const weight = this.clamp01(coOccurrenceScore * 5 + (relationType ? 0.3 : 0));
            const key = `${cand.a.id}_${cand.b.id}`;

            if (!relationSet.has(key)) {
                relationSet.add(key);
                relations.push({
                    fromId: cand.a.id,
                    toId: cand.b.id,
                    type: relationType || '互动',
                    weight: this.round2(weight)
                });

                cand.a.relationships.push({
                    targetId: cand.b.id,
                    targetName: cand.b.name,
                    type: relationType || '互动'
                });
                cand.b.relationships.push({
                    targetId: cand.a.id,
                    targetName: cand.a.name,
                    type: relationType || '互动'
                });
            }
        }

        return relations
            .sort((a, b) => b.weight - a.weight)
            .slice(0, 30);
    }

    private calculateCoOccurrence(text: string, nameA: string, nameB: string, totalLength: number): number {
        // AR77 缺陷 313：旧实现只按 nameA 出现次数做分母（单向）。角色表按出现次数
        // 降序排列时 A 恒为主角，单向比率天然偏小（纪宁→余薇 0.056 vs 余薇→纪宁 0.948）。
        // 改为双向取大：任意一方经常提到对方都算强共现。
        const windowSize = 200;
        const directed = (from: string, to: string): number => {
            let total = 0;
            let co = 0;
            let idx = 0;
            while ((idx = text.indexOf(from, idx)) !== -1) {
                total += 1;
                const start = Math.max(0, idx - windowSize);
                const end = Math.min(text.length, idx + from.length + windowSize);
                if (text.slice(start, end).includes(to)) co += 1;
                idx += from.length;
            }
            return total > 0 ? co / total : 0;
        };
        return Math.max(directed(nameA, nameB), directed(nameB, nameA));
    }

    /**
     * 判定两个角色之间的关系类型。
     *
     * ## AR77 缺陷 170（真实输出发现）：共现窗口判据会把关系套错人
     *
     * 旧实现：A 与 B 在 150 字窗口内共现、且窗口里出现过亲属词，就判成该关系。
     * 但「窗口里出现父亲」完全不代表「A 是 B 的父亲」。实测真实书稿产出的
     * 30 条关系里 **12 条「父亲」+ 9 条「母亲」**，而书里根本没有这么多亲子对——
     * 典型误判：
     * ```
     * 「这是你白叔，是你父亲的生死兄弟」  纪宁 + 白叔 + 父亲 → 被判「纪宁-白叔：父亲」
     * 「母亲，还有你白叔，会在上面看着你」 纪宁 + 白叔 + 母亲 → 被判「纪宁-白叔：母亲」
     * ```
     *
     * ## 现在的判据：看**句法邻近**
     *
     * 亲属词必须与其中一个名字**紧邻**（中间只隔 0–4 个字符），才算这两个人之间的
     * 关系。这样「你父亲」指代的是说话对象/主语，「你白叔」不会抢走「父亲」。
     *
     * 判据仍是通用的（不依赖具体人名/题材）：靠「亲属词紧邻名字」这个中文
     * 结构事实，而不是靠窗口共现。
     *
     * @param text - 全文
     * @param nameA - 角色 A
     * @param nameB - 角色 B
     * @returns 关系类型；无紧邻证据时 null
     */
    /**
     * 收集两个角色共现的上下文片段（供 LLM 判定关系用）。
     *
     * 只取「两名字同时出现」的句子（最多 2 句、每句 ≤120 字）——
     * 足够 LLM 判断称谓归属，又不会把整本书塞进 prompt。
     *
     * @param text - 全文
     * @param nameA - 角色 A
     * @param nameB - 角色 B
     * @returns 上下文片段数组
     */
    private collectPairContexts(text: string, nameA: string, nameB: string): string[] {
        const contexts: string[] = [];
        const MAX_CONTEXTS = 2;
        let idx = 0;

        while ((idx = text.indexOf(nameA, idx)) !== -1 && contexts.length < MAX_CONTEXTS) {
            let sentenceStart = idx;
            while (sentenceStart > 0 && !/[。！？；\n]/.test(text[sentenceStart - 1])) sentenceStart -= 1;
            let sentenceEnd = idx + nameA.length;
            while (sentenceEnd < text.length && !/[。！？；\n]/.test(text[sentenceEnd])) sentenceEnd += 1;
            const sentence = text.slice(sentenceStart, sentenceEnd);
            if (sentence.includes(nameB) && !contexts.includes(sentence)) {
                contexts.push(sentence.slice(0, 120));
            }
            idx += nameA.length;
        }
        return contexts;
    }

    private detectRelationType(text: string, nameA: string, nameB: string): string | null {
        const SENTENCE_PUNCT = /[。！？；\n]/;
        const MAX_GAP = 4;
        let idx = 0;

        while ((idx = text.indexOf(nameA, idx)) !== -1) {
            // 取**句子**边界（不跨标点），确保关系词归属的是一句话
            let sentenceStart = idx;
            while (sentenceStart > 0 && !SENTENCE_PUNCT.test(text[sentenceStart - 1])) {
                sentenceStart -= 1;
            }
            let sentenceEnd = idx + nameA.length;
            while (sentenceEnd < text.length && !SENTENCE_PUNCT.test(text[sentenceEnd])) {
                sentenceEnd += 1;
            }
            const sentence = text.slice(sentenceStart, sentenceEnd);

            if (!sentence.includes(nameB)) {
                idx += nameA.length;
                continue;
            }

            for (const rel of RELATION_KEYWORDS) {
                for (const word of rel.words) {
                    // 关键：关系词必须与**两个名字都紧邻**（各自中间至多 MAX_GAP 个
                    // 非标点字符）。只看「其中一个名字与关系词相邻」会把
                    // 「纪宁的父亲是纪一川，母亲是尉迟雪」里的「母亲」错配给
                    // 纪宁-纪一川这一对（缺陷 170 的第二形态）。
                    if (this.isAdjacent(sentence, word, nameA, MAX_GAP)
                        && this.isAdjacent(sentence, word, nameB, MAX_GAP)) {
                        return rel.type;
                    }
                }
            }
            idx += nameA.length;
        }

        return null;
    }

    /**
     * 判断「关系词」与「名字」在文本中是否紧邻。
     *
     * 允许 `关系词 + 名字`（父亲纪一川）或 `名字 + 关系词`（纪宁的父亲）
     * 两种顺序，中间至多 `maxGap` 个字符且不含句子标点。
     *
     * @param context - 句子级上下文
     * @param relationWord - 亲属/关系词
     * @param name - 角色名
     * @param maxGap - 允许的最大间隔字符数
     * @returns 是否紧邻
     */
    /**
     * 判断长名是否在文中「独立出现」过（AR77 缺陷 169）。
     *
     * ## 为什么需要
     *
     * 「纪宁」与「纪宁连」只差一字，包含关系判据会认为可能是简称/尊称。
     * 但「纪宁连」是「纪宁连退数步」这类句子的切片——它**从不独立出现**，
     * 总跟在主名后面。而真别名（如「宁儿」「纪兄」）会在别处独立指代。
     *
     * ## 判据
     *
     * 统计长名出现的位置，检查**长名起点前一个字是否构成短名的一部分**：
     * - 若前一个字不在短名里 → 该次是独立出现；
     * - 独立出现次数占长名总出现次数的比例 ≥ 10% 才认为是真别名。
     *
     * 切片（纪宁连）永远紧跟在「纪宁」后，前一个字是「宁」→ 独立率 0%。
     *
     * @param text - 全文
     * @param shorter - 短名（主名）
     * @param longer - 长名（候选别名）
     * @returns 长名是否独立出现过
     */
    private appearsIndependently(text: string, shorter: string, longer: string): boolean {
        const shorterChars = new Set(shorter.split(''));
        let total = 0;
        let independent = 0;
        let idx = 0;
        while ((idx = text.indexOf(longer, idx)) !== -1) {
            total += 1;
            const prevChar = idx > 0 ? text[idx - 1] : '';
            // AR77 缺陷 169 续（真实数据验证）：切片常出现在**句子/引号开头**
            // 的主语位置，此时前一个字是标点而非短名末字。实测「纪宁连」的
            // 5 次出现全部是 `"黑伯。"纪宁连喊道` / `"母亲。"纪宁连道` 这类形态——
            // 只查「前一字是不是短名成员」会把它们全判成独立出现。
            //
            // 所以这里追加一条：前一个字是**标点或空白**时，也不算独立出现。
            // 真别名出现在句首同样是合法的，但它还必须在**句中**独立出现过
            //（前一个是普通汉字且不属于短名），才够格。
            const isWordChar = /[\u4e00-\u9fa5]/.test(prevChar) && !shorterChars.has(prevChar);
            if (isWordChar) {
                independent += 1;
            }
            idx += longer.length;
        }
        if (total === 0) return false;
        return independent / total >= 0.1;
    }

    private isAdjacent(context: string, relationWord: string, name: string, maxGap: number): boolean {
        const patterns = [
            new RegExp(`${this.escapeRegExp(relationWord)}[^。！？；，,、\\n]{0,${maxGap}}${this.escapeRegExp(name)}`),
            new RegExp(`${this.escapeRegExp(name)}[^。！？；，,、\\n]{0,${maxGap}}${this.escapeRegExp(relationWord)}`),
        ];
        return patterns.some(p => p.test(context));
    }

    private analyzeCharacterArcs(text: string, characters: Character[], totalLength: number): void {
        // AR77 缺陷 316：能力归属需要全角色名（含别名）做分句主语/引语说话人判定。
        const rosterNames = characters.flatMap(c => [c.name, ...(c.aliases ?? [])]);
        for (const char of characters) {
            const initialState = this.extractInitialState(text, char, totalLength, rosterNames);
            const growthNodes = this.extractGrowthNodes(text, char, totalLength);
            const finalState = this.extractFinalState(text, char, totalLength, rosterNames);
            const transformationType = this.determineTransformationType(char, growthNodes);
            const completeness = this.calculateArcCompleteness(char, growthNodes, totalLength);

            char.characterArc = {
                initialState,
                growthNodes,
                transformationType,
                finalState,
                completeness
            };
        }
    }

    private extractInitialState(text: string, char: Character, totalLength: number, rosterNames?: string[]): CharacterArc['initialState'] {
        const startPortion = text.substring(0, Math.floor(totalLength * 0.2));
        const personality = this.extractPersonality(startPortion, char.name);
        const abilities = this.extractAbilities(startPortion, char.name, rosterNames);
        const goals = this.extractGoals(startPortion, char.name);
        const description = this.extractFirstSentenceDescription(text, char.name);

        return {
            personality: personality.slice(0, 5),
            abilities: abilities.slice(0, 5),
            goals,
            description
        };
    }

    private extractFinalState(text: string, char: Character, totalLength: number, rosterNames?: string[]): CharacterArc['finalState'] {
        const startIdx = Math.floor(totalLength * 0.7);
        const endPortion = text.substring(startIdx);
        const personality = this.extractPersonality(endPortion, char.name);
        const abilities = this.extractAbilities(endPortion, char.name, rosterNames);
        const description = this.extractFirstSentenceDescription(endPortion, char.name);

        return {
            personality: personality.slice(0, 5),
            abilities: abilities.slice(0, 5),
            description
        };
    }

    /**
     * 从角色首次出现的上下文中提取第一句话作为 description（1-2 句概述）
     * 不再截取原文段落，避免 description 过长
     */
    private extractFirstSentenceDescription(text: string, name: string): string | undefined {
        const contextWindow = 100;
        let idx = 0;
        while ((idx = text.indexOf(name, idx)) !== -1) {
            const start = Math.max(0, idx - contextWindow);
            const end = Math.min(text.length, idx + name.length + contextWindow);
            const context = text.substring(start, end);
            // 提取第一句话
            const sentenceMatch = context.match(/[^。！？]+[。！？]/);
            if (sentenceMatch && sentenceMatch[0].includes(name)) {
                const sentence = sentenceMatch[0].trim();
                // AR77 缺陷 318：截断时保留角色名。
                return this.clipSentenceKeepingName(sentence, name, 60);
            }
            idx += name.length;
        }
        return undefined;
    }

    private extractGoals(text: string, name: string): string[] {
        const goals: string[] = [];
        const goalKeywords = ['想要', '必须', '为了', '目标', '梦想', '愿望', '希望', '立志', '发誓', '决心', '追求', '理想'];
        const contextWindow = 80;

        for (const keyword of goalKeywords) {
            let idx = 0;
            while ((idx = text.indexOf(keyword, idx)) !== -1) {
                const start = Math.max(0, idx - contextWindow);
                const end = Math.min(text.length, idx + keyword.length + contextWindow);
                const context = text.substring(start, end);
                if (context.includes(name)) {
                    // AR77 缺陷 310：同句必须含角色名。
                    const sentence = this.extractOwnedSentence(context, keyword, name);
                    if (sentence) {
                        // AR77 缺陷 318：截断时保留角色名（旧实现直接取前 30 字会切掉名字）。
                        const refined = this.clipSentenceKeepingName(sentence, name, 30);
                        if (!goals.includes(refined)) {
                            goals.push(refined);
                        }
                    }
                }
                idx += keyword.length;
            }
        }

        return goals.slice(0, 5);
    }

    private extractGrowthNodes(text: string, char: Character, totalLength: number): CharacterArc['growthNodes'] {
        const nodes: CharacterArc['growthNodes'] = [];
        const contextWindow = 100;

        const changeKeywords = [
            { keyword: '突破', type: '能力提升' },
            { keyword: '觉醒', type: '觉醒' },
            { keyword: '顿悟', type: '顿悟' },
            { keyword: '蜕变', type: '蜕变' },
            { keyword: '成长', type: '成长' },
            { keyword: '变强', type: '实力提升' },
            { keyword: '晋升', type: '晋升' },
            { keyword: '升级', type: '升级' },
            { keyword: '黑化', type: '黑化' },
            { keyword: '堕落', type: '堕落' },
            { keyword: '醒悟', type: '醒悟' },
            { keyword: '后悔', type: '反思' },
            { keyword: '改变', type: '转变' },
            { keyword: '学会', type: '新技能' },
            { keyword: '掌握', type: '掌握能力' },
            { keyword: '获得', type: '获得' },
            { keyword: '失去', type: '失去' },
            { keyword: '背叛', type: '背叛' },
            { keyword: '复仇', type: '复仇' },
            { keyword: '牺牲', type: '牺牲' }
        ];

        for (const { keyword, type } of changeKeywords) {
            let idx = 0;
            while ((idx = text.indexOf(keyword, idx)) !== -1) {
                const start = Math.max(0, idx - contextWindow);
                const end = Math.min(text.length, idx + keyword.length + contextWindow);
                const context = text.substring(start, end);
                if (context.includes(char.name)) {
                    // AR77 缺陷 310：同句必须含角色名（旧实现只验窗口）。
                    const sentence = this.extractOwnedSentence(context, keyword, char.name);
                    if (sentence) {
                        const position = idx / totalLength;
                        const trigger = this.findTrigger(context, keyword);
                        // AR77 缺陷 318：截断时保留角色名（旧实现直接取前 30 字会切掉名字）。
                        const refinedEvent = this.clipSentenceKeepingName(sentence, char.name, 30);
                        nodes.push({
                            position: this.clamp01(position),
                            event: refinedEvent,
                            changeType: type,
                            trigger
                        });
                    }
                }
                idx += keyword.length;
            }
        }

        // AR77 缺陷 318：同一句命中多个成长关键词（突破/掌握/获得…）会生成多条
        // 完全相同的节点（实测 643 条 growthNodes 里 162 条重复），按 event 去重。
        const seen = new Set<string>();
        const deduped = nodes
            .sort((a, b) => a.position - b.position)
            .filter(n => {
                if (seen.has(n.event)) return false;
                seen.add(n.event);
                return true;
            });
        return deduped.slice(0, 15);
    }

    private findTrigger(context: string, keyword: string): string | undefined {
        const triggerPatterns = [
            /因为(.+?)[，。！？]/,
            /由于(.+?)[，。！？]/,
            /在(.+?)之后/,
            /经过(.+?)[，。！？]/,
            /通过(.+?)[，。！？]/
        ];
        for (const pattern of triggerPatterns) {
            const match = context.match(pattern);
            if (match && match[1].length < 50) {
                return match[1].trim();
            }
        }
        return undefined;
    }

    private determineTransformationType(char: Character, growthNodes: CharacterArc['growthNodes']): CharacterArc['transformationType'] {
        if (growthNodes.length === 0) return 'stable';

        let growthCount = 0;
        let fallCount = 0;
        let awakeningCount = 0;
        let darkeningCount = 0;

        for (const node of growthNodes) {
            const t = node.changeType;
            if (['能力提升', '成长', '晋升', '升级', '新技能', '掌握能力', '获得', '顿悟', '蜕变'].includes(t)) {
                growthCount++;
            } else if (['堕落', '失去', '背叛'].includes(t)) {
                fallCount++;
            } else if (['觉醒', '醒悟', '反思', '转变'].includes(t)) {
                awakeningCount++;
            } else if (['黑化', '复仇'].includes(t)) {
                darkeningCount++;
            }
        }

        const total = growthNodes.length;
        const growthRatio = growthCount / total;
        const fallRatio = fallCount / total;
        const awakeningRatio = awakeningCount / total;
        const darkeningRatio = darkeningCount / total;

        if (darkeningRatio > 0.4) return 'darkening';
        if (awakeningRatio > 0.4) return 'awakening';
        if (fallRatio > 0.4) return 'fall';
        if (growthRatio > 0.3) return 'growth';
        if (char.growthStages.length > 3) return 'growth';
        return 'stable';
    }

    private calculateArcCompleteness(char: Character, growthNodes: CharacterArc['growthNodes'], totalLength: number): number {
        if (growthNodes.length === 0) return 0;

        const hasStart = char.firstAppearance < 0.3;
        const hasEnd = char.lastAppearance > 0.7;
        const nodeCount = Math.min(growthNodes.length, 10);
        const spreadScore = this.calculateNodeSpread(growthNodes);
        const varietyScore = new Set(growthNodes.map(n => n.changeType)).size / 5;

        let score = 0;
        score += hasStart ? 15 : 5;
        score += hasEnd ? 15 : 5;
        score += Math.min(nodeCount * 5, 30);
        score += spreadScore * 25;
        score += Math.min(varietyScore * 20, 20);

        return Math.round(Math.min(score, 100));
    }

    private calculateNodeSpread(nodes: CharacterArc['growthNodes']): number {
        if (nodes.length < 2) return 0;
        const positions = nodes.map(n => n.position).sort((a, b) => a - b);
        const first = positions[0];
        const last = positions[positions.length - 1];
        const span = last - first;

        let gaps = 0;
        for (let i = 1; i < positions.length; i++) {
            gaps += positions[i] - positions[i - 1];
        }
        const avgGap = gaps / (positions.length - 1);
        const evenness = 1 - Math.abs(avgGap - span / (positions.length - 1)) / span;

        return Math.max(0, Math.min(1, span * 0.6 + evenness * 0.4));
    }

    private analyzeCharacterImportance(
        text: string,
        characters: Character[],
        relations: CharacterRelation[],
        totalLength: number
    ): void {
        const totalDialogues = this.countTotalDialogues(text, characters);
        const totalPerspective = this.countTotalPerspective(text, characters);
        const totalMentions = characters.reduce((sum, c) => sum + c.mentionCount, 0);

        // AR77 缺陷 168：剧情推动分改为**相对归因**。
        //
        // 旧实现 `Math.min(hitCount / 50, 1)` 硬编码饱和：命中 50 次就满分，
        // 于是主角（2606 次提及）和配角（458 次）都拿 100，完全没有区分度。
        // 现在先统计全体角色的剧情关键词命中数，再以**最大值**为分母归一化——
        // 第一名 100，其余按真实比例递减。
        const keyEventCounts = new Map<string, number>();
        for (const char of characters) {
            keyEventCounts.set(char.name, this.countPlotKeywordHits(text, char.name));
        }
        const maxKeyEvents = Math.max(1, ...keyEventCounts.values());

        for (const char of characters) {
            const appearanceFrequency = totalMentions > 0 ? char.mentionCount / totalMentions : 0;
            const dialogueCount = this.countCharacterDialogues(text, char.name);
            const dialogueRatio = totalDialogues > 0 ? dialogueCount / totalDialogues : 0;
            const keyEventCount = keyEventCounts.get(char.name) ?? 0;
            char.keyEventCount = keyEventCount;
            const plotDrivingScore = keyEventCount / maxKeyEvents;
            const relationshipCentrality = this.calculateRelationshipCentrality(char, relations, characters);
            const perspectiveCount = this.countCharacterPerspective(text, char.name);
            const perspectiveRatio = totalPerspective > 0 ? perspectiveCount / totalPerspective : 0;
            // firstAppearance 权重：越早出场分越高（0-1 归一化）
            const firstAppearanceScore = 1 - char.firstAppearance;

            const totalScore = this.round2(
                appearanceFrequency * 0.30 +
                firstAppearanceScore * 0.20 +
                dialogueRatio * 0.20 +
                plotDrivingScore * 0.15 +
                relationshipCentrality * 0.10 +
                perspectiveRatio * 0.05
            );

            const tier = this.determineImportanceTier(totalScore, char);

            char.dialogueCount = dialogueCount;
            char.perspectiveCount = perspectiveCount;
            char.importance = {
                appearanceFrequency: this.round2(appearanceFrequency * 100),
                dialogueRatio: this.round2(dialogueRatio * 100),
                plotDrivingScore: this.round2(plotDrivingScore * 100),
                relationshipCentrality: this.round2(relationshipCentrality * 100),
                perspectiveRatio: this.round2(perspectiveRatio * 100),
                totalScore: this.round2(totalScore * 100),
                tier
            };
        }

        characters.sort((a, b) => (b.importance?.totalScore ?? 0) - (a.importance?.totalScore ?? 0));
    }

    private countTotalDialogues(text: string, characters: Character[]): number {
        let total = 0;
        for (const char of characters) {
            total += this.countCharacterDialogues(text, char.name);
        }
        return total || 1;
    }

    private countCharacterDialogues(text: string, name: string): number {
        let count = 0;
        for (const verb of DIALOGUE_VERBS) {
            const pattern = name + verb;
            let idx = 0;
            while ((idx = text.indexOf(pattern, idx)) !== -1) {
                count++;
                idx += pattern.length;
            }
        }
        return count;
    }

    private countTotalPerspective(text: string, characters: Character[]): number {
        let total = 0;
        for (const char of characters) {
            total += this.countCharacterPerspective(text, char.name);
        }
        return total || 1;
    }

    private countCharacterPerspective(text: string, name: string): number {
        const perspectiveMarkers = [`${name}心想`, `${name}暗道`, `${name}暗想`, `${name}默念`, `${name}心中`, `${name}觉得`, `${name}知道`];
        let count = 0;
        for (const marker of perspectiveMarkers) {
            let idx = 0;
            while ((idx = text.indexOf(marker, idx)) !== -1) {
                count++;
                idx += marker.length;
            }
        }
        return count;
    }

    /**
     * 统计角色在剧情关键词上下文中的命中次数（AR77 缺陷 168）。
     *
     * 只返回**原始次数**，归一化交给调用方按「全体角色最大值」做——
     * 旧实现 `Math.min(hitCount / 50, 1)` 硬编码饱和，主角与配角都撞 100。
     *
     * @param text - 全文
     * @param name - 角色名
     * @returns 命中次数（非负整数）
     */
    private countPlotKeywordHits(text: string, name: string): number {
        const plotKeywords = [
            '决定', '计划', '命令', '带领', '发起', '阻止', '成功', '失败',
            '杀死', '击败', '战胜', '拯救', '帮助', '背叛', '复仇', '突破',
            '获得', '失去', '发现', '揭开', '秘密', '真相', '阴谋', '危机'
        ];
        const contextWindow = 100;
        let hitCount = 0;

        for (const keyword of plotKeywords) {
            let idx = 0;
            while ((idx = text.indexOf(keyword, idx)) !== -1) {
                const start = Math.max(0, idx - contextWindow);
                const end = Math.min(text.length, idx + keyword.length + contextWindow);
                const context = text.substring(start, end);
                if (context.includes(name)) {
                    hitCount++;
                }
                idx += keyword.length;
            }
        }

        return hitCount;
    }

    private calculateRelationshipCentrality(
        char: Character,
        relations: CharacterRelation[],
        characters: Character[]
    ): number {
        const directRelations = relations.filter(
            r => r.fromId === char.id || r.toId === char.id
        );
        const degree = directRelations.length;
        const maxDegree = Math.max(characters.length - 1, 1);

        let weightedSum = 0;
        for (const rel of directRelations) {
            weightedSum += rel.weight;
        }

        const degreeScore = degree / maxDegree;
        const weightScore = Math.min(weightedSum / 3, 1);

        return degreeScore * 0.6 + weightScore * 0.4;
    }

    private determineImportanceTier(score: number, char: Character): CharacterImportance['tier'] {
        if (char.role === 'protagonist') return 'protagonist';
        if (score > 0.5) return 'core_supporting';
        if (score > 0.25) return 'important_supporting';
        if (score > 0.1) return 'minor_supporting';
        return 'extra';
    }

    private buildCharacterTimelines(text: string, characters: Character[], totalLength: number): void {
        for (const char of characters) {
            const events: CharacterTimelineEvent[] = [];

            events.push({
                position: char.firstAppearance,
                type: 'appearance',
                title: '首次出场',
                description: `${char.name} 首次登场`
            });

            if (char.growthStages) {
                for (const stage of char.growthStages) {
                    events.push({
                        position: stage.position,
                        type: 'growth',
                        title: stage.description.length > 30 ? stage.description.substring(0, 30) + '...' : stage.description,
                        description: stage.description
                    });
                }
            }

            if (char.characterArc?.growthNodes) {
                for (const node of char.characterArc.growthNodes) {
                    events.push({
                        position: node.position,
                        type: 'turning_point',
                        title: node.changeType,
                        description: node.event
                    });
                }
            }

            const relationEvents = this.extractRelationTimelineEvents(text, char, totalLength);
            events.push(...relationEvents);

            events.push({
                position: char.lastAppearance,
                type: 'appearance',
                title: '最后出场',
                description: `${char.name} 最后一次出场`
            });

            char.timeline = events
                .sort((a, b) => a.position - b.position)
                .slice(0, 20);
        }
    }

    private extractRelationTimelineEvents(text: string, char: Character, totalLength: number): CharacterTimelineEvent[] {
        const events: CharacterTimelineEvent[] = [];
        const relationEventKeywords = ['相遇', '认识', '结识', '结拜', '决裂', '反目', '和好', '和解', '告白', '订婚'];
        const contextWindow = 120;

        for (const keyword of relationEventKeywords) {
            let idx = 0;
            while ((idx = text.indexOf(keyword, idx)) !== -1) {
                const start = Math.max(0, idx - contextWindow);
                const end = Math.min(text.length, idx + keyword.length + contextWindow);
                const context = text.substring(start, end);
                if (context.includes(char.name)) {
                    // AR77 缺陷 310：同句必须含角色名（旧实现只验窗口）。
                    const sentence = this.extractOwnedSentence(context, keyword, char.name);
                    if (sentence) {
                        events.push({
                            position: this.clamp01(idx / totalLength),
                            type: 'relationship',
                            title: keyword,
                            description: sentence
                        });
                    }
                }
                idx += keyword.length;
            }
        }

        return events;
    }

    private analyzeRelationDetails(text: string, characters: Character[], totalLength: number): CharacterRelationDetail[] {
        const details: CharacterRelationDetail[] = [];
        const processed = new Set<string>();

        for (let i = 0; i < characters.length; i++) {
            for (let j = i + 1; j < characters.length; j++) {
                const charA = characters[i];
                const charB = characters[j];
                const key = `${charA.id}_${charB.id}`;
                if (processed.has(key)) continue;

                const coOccurrenceScore = this.calculateCoOccurrence(text, charA.name, charB.name, totalLength);
                const relationType = this.detectRelationType(text, charA.name, charB.name);
                const strength = this.calculateRelationStrength(text, charA.name, charB.name, totalLength);

                if (coOccurrenceScore > 0.02 || relationType || strength > 0.15) {
                    const history = this.extractRelationHistory(text, charA.name, charB.name, totalLength);
                    const keyEvents = this.extractKeyRelationEvents(text, charA.name, charB.name, totalLength);

                    details.push({
                        fromId: charA.id,
                        toId: charB.id,
                        type: relationType || '互动',
                        strength: this.round2(strength * 100),
                        history,
                        keyEvents
                    });
                    processed.add(key);
                }
            }
        }

        return details
            .sort((a, b) => b.strength - a.strength)
            .slice(0, 30);
    }

    /**
     * 用全文重建角色关系图（AR77 缺陷 312/313）。
     *
     * ## 为什么必须重建而不是只重算权重
     *
     * 分段路径的关系来自每一段的 `analyzeRelations()`：段内只看得见该段的角色
     * 子集，很多「同一句反复出现」的全局关系在**每一段**里都凑不够阈值
     * （实测《莽荒纪》161 角色只有 99 条边、88 个角色零关系，补发现的 38 个角色
     * 一条边也没有；纪宁↔纪一川同句共现 146 次却不在关系网里）。
     * reconcile 若只遍历「旧边」重算权重，这些缺失边永远补不回来。
     *
     * ## 判据（全文级、对称）
     *
     * 1. **句级共现**：同一句（`。！？；\n` 切分，目录行已空白化）同时出现两个角色
     *    记 1；要求 `sentCount >= 2` 且 `sentCount / min(两人句子总数) >= 0.05`；
     * 2. **旧边保留**：分段已有边且 `窗口共现率 >= 0.03` 或 `sentCount >= 1` 保留
     *    （保住规则/LLM 判定的具体关系类型）；
     * 3. **强度（0–1，对称）**：取两个方向共现率/近距离率的**较大值**
     *    （`max` 而不是只按 A→B；主角色排在数组首位时单向公式把权重压到 1/17），
     *    再叠加句级共现的 log 归一化与出现次数均衡度。
     *
     * @param text - 全文（建议已空白化目录行）
     * @param characters - 角色表
     * @param oldRelations - 分段合并后的旧边（用于保留具体关系类型）
     * @returns 重建后的关系列表（按 weight 降序）
     */
    rebuildRelationsFromFullText(
        text: string,
        characters: Character[],
        oldRelations: CharacterRelation[],
    ): CharacterRelation[] {
        if (characters.length < 2 || !text) return oldRelations;

        const nameToId = new Map<string, string>();
        const byId = new Map<string, Character>();
        for (const c of characters) {
            byId.set(c.id, c);
            for (const n of [c.name, ...(c.aliases ?? [])]) {
                if (n && !nameToId.has(n)) nameToId.set(n, c.id);
            }
        }
        const names = Array.from(nameToId.keys()).sort((a, b) => b.length - a.length);
        if (names.length === 0) return oldRelations;
        const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const master = new RegExp(names.map(escapeRe).join('|'), 'g');
        const pairKeyOf = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

        // 1) 位置表（AR77 缺陷 328：跳过被 LLM 判为复合词/地名/组织的命中，
        // 例如 应龙卫 里的 应龙 不算应龙的共现）
        const posById = new Map<string, number[]>();
        master.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = master.exec(text)) !== null) {
            const id = nameToId.get(m[0]);
            if (!id) continue;
            const owner = byId.get(id);
            if (owner && this.isCompoundExcluded(owner, text, m.index, m[0])) continue;
            let arr = posById.get(id);
            if (!arr) { arr = []; posById.set(id, arr); }
            arr.push(m.index);
        }

        // 2) 句级共现（AR77 缺陷 329：引号感知切分——`“A。”B道。` 是一句，
        // 旧切分把对白与归属语拆成两句，共现句数被低估、对话里提到的名字与
        // 归属主语分离）
        const sentTotal = new Map<string, number>();
        const pairSent = new Map<string, number>();
        for (const span of splitSentenceSpans(text)) {
            const sentence = text.slice(span.start, span.end);
            if (sentence.trim().length === 0) continue;
            master.lastIndex = 0;
            const seen = new Set<string>();
            let mm: RegExpExecArray | null;
            while ((mm = master.exec(sentence)) !== null) {
                const id = nameToId.get(mm[0]);
                if (id) seen.add(id);
            }
            if (seen.size === 0) continue;
            const ids = Array.from(seen);
            for (const id of ids) sentTotal.set(id, (sentTotal.get(id) ?? 0) + 1);
            for (let x = 0; x < ids.length; x += 1) {
                for (let y = x + 1; y < ids.length; y += 1) {
                    const k = pairKeyOf(ids[x], ids[y]);
                    pairSent.set(k, (pairSent.get(k) ?? 0) + 1);
                }
            }
        }

        const oldByPair = new Map<string, CharacterRelation>();
        for (const r of oldRelations) {
            if (!byId.has(r.fromId) || !byId.has(r.toId) || r.fromId === r.toId) continue;
            const k = pairKeyOf(r.fromId, r.toId);
            if (!oldByPair.has(k)) oldByPair.set(k, r);
        }
        const candidateKeys = new Set<string>(pairSent.keys());
        for (const k of oldByPair.keys()) candidateKeys.add(k);
        if (candidateKeys.size === 0) return [];

        // 3) 逐对算对称指标
        const WINDOW = 200;
        const CLOSE_WINDOW = 50;
        const countWithin = (from: number[], to: number[], window: number): number => {
            let co = 0;
            let lo = 0;
            for (const p of from) {
                while (lo < to.length && to[lo] < p - window) lo += 1;
                let k = lo;
                let found = false;
                while (k < to.length && to[k] <= p + window) {
                    if (Math.abs(to[k] - p) <= window) { found = true; break; }
                    k += 1;
                }
                if (found) co += 1;
            }
            return co;
        };
        const hasNameContainment = (a: Character, b: Character): boolean => {
            const na = [a.name, ...(a.aliases ?? [])];
            const nb = [b.name, ...(b.aliases ?? [])];
            return na.some(x => nb.some(y => x !== y && (x.includes(y) || y.includes(x))));
        };

        type PairStats = {
            key: string;
            a: string;
            b: string;
            sentCount: number;
            sentRatio: number;
            coMaxRatio: number;
            closeMaxRatio: number;
            balance: number;
        };
        const stats: PairStats[] = [];
        for (const key of candidateKeys) {
            const [idA, idB] = key.split('|');
            const ca = byId.get(idA);
            const cb = byId.get(idB);
            if (!ca || !cb) continue;
            if (hasNameContainment(ca, cb)) continue;
            const posA = posById.get(idA) ?? [];
            const posB = posById.get(idB) ?? [];
            if (posA.length === 0 || posB.length === 0) continue;
            const coA = countWithin(posA, posB, WINDOW);
            const coB = countWithin(posB, posA, WINDOW);
            const closeA = countWithin(posA, posB, CLOSE_WINDOW);
            const closeB = countWithin(posB, posA, CLOSE_WINDOW);
            const coMaxRatio = Math.max(coA / posA.length, coB / posB.length);
            const closeMaxRatio = Math.max(coA > 0 ? closeA / coA : 0, coB > 0 ? closeB / coB : 0);
            const balance = Math.min(posA.length, posB.length) / Math.max(posA.length, posB.length, 1);
            const sentCount = pairSent.get(key) ?? 0;
            const rarerSent = Math.min(sentTotal.get(idA) ?? 0, sentTotal.get(idB) ?? 0);
            const sentRatio = rarerSent > 0 ? sentCount / rarerSent : 0;
            const graphEdge = sentCount >= 2 && sentRatio >= 0.05;
            const keepOld = oldByPair.has(key) && (coMaxRatio >= 0.03 || sentCount >= 1);
            if (!graphEdge && !keepOld) continue;
            stats.push({ key, a: idA, b: idB, sentCount, sentRatio, coMaxRatio, closeMaxRatio, balance });
        }
        if (stats.length === 0) return [];

        let maxSent = 1;
        for (const st of stats) if (st.sentCount > maxSent) maxSent = st.sentCount;
        const logNorm = (v: number): number => (v <= 0 ? 0 : Math.min(1, Math.log10(v + 1) / Math.log10(maxSent + 1)));

        const out: CharacterRelation[] = [];
        for (const st of stats) {
            // AR77 缺陷 313：对称强度 = 双向共现率较大值 0.40 + 句级共现 log 归一化 0.35
            // + 近距离率 0.15 + 出现均衡度 0.10。
            const weight = this.clamp01(
                st.coMaxRatio * 0.40 + logNorm(st.sentCount) * 0.35 + st.closeMaxRatio * 0.15 + st.balance * 0.10,
            );
            const old = oldByPair.get(st.key);
            out.push({
                fromId: st.a,
                toId: st.b,
                type: old && old.type && old.type !== '互动' ? old.type : '互动',
                weight: this.round2(weight),
            });
        }
        return out.sort((x, y) => (y.weight ?? 0) - (x.weight ?? 0));
    }

    private calculateRelationStrength(text: string, nameA: string, nameB: string, totalLength: number): number {
        // AR77 缺陷 313：旧公式只按「从 nameA 出发」的方向算 coCount/totalA。
        // 角色数组按 mentionCount 降序，A 总是更常出现的一方（如 纪宁 43929 vs 余薇 1316）：
        // 从 纪宁 出发的 ratio 只有 0.056，从 余薇 出发是 0.948 —— 同一个关系两向差 17 倍，
        // 落到报告里 纪宁↔余薇 只剩 0.19（全文真实共现很强）。
        // 改为**双向对称**：两边各自算共现率/近距离率，取较大值（只要任意一方
        // 经常提到对方，关系就成立），再叠加出现次数均衡度（避免 1 次偶遇被高估）。
        const windowSize = 200;
        const closeWindow = 50;
        const directed = (from: string, to: string) => {
            let total = 0;
            let co = 0;
            let close = 0;
            let idx = 0;
            while ((idx = text.indexOf(from, idx)) !== -1) {
                total += 1;
                const start = Math.max(0, idx - windowSize);
                const end = Math.min(text.length, idx + from.length + windowSize);
                if (text.slice(start, end).includes(to)) {
                    co += 1;
                    const cStart = Math.max(0, idx - closeWindow);
                    const cEnd = Math.min(text.length, idx + from.length + closeWindow);
                    if (text.slice(cStart, cEnd).includes(to)) close += 1;
                }
                idx += from.length;
            }
            return {
                total,
                coRatio: total > 0 ? co / total : 0,
                closeRatio: co > 0 ? close / co : 0,
            };
        };
        const a = directed(nameA, nameB);
        const b = directed(nameB, nameA);
        if (a.total === 0 || b.total === 0) return 0;
        const cooccurrenceRatio = Math.max(a.coRatio, b.coRatio);
        const closeRatio = Math.max(a.closeRatio, b.closeRatio);
        const mentionBalance = Math.min(a.total, b.total) / Math.max(a.total, b.total, 1);
        return this.clamp01(cooccurrenceRatio * 0.5 + closeRatio * 0.3 + mentionBalance * 0.2);
    }

    private extractRelationHistory(
        text: string,
        nameA: string,
        nameB: string,
        totalLength: number
    ): CharacterRelationDetail['history'] {
        const history: CharacterRelationDetail['history'] = [];
        const changeEvents = [
            { keyword: '相遇', from: '陌生', to: '认识' },
            { keyword: '认识', from: '陌生', to: '认识' },
            { keyword: '朋友', from: '认识', to: '朋友' },
            { keyword: '结拜', from: '朋友', to: '兄弟' },
            { keyword: '师父', from: '认识', to: '师徒' },
            { keyword: '徒弟', from: '认识', to: '师徒' },
            { keyword: '喜欢', from: '朋友', to: '暧昧' },
            { keyword: '告白', from: '暧昧', to: '情侣' },
            { keyword: '在一起', from: '暧昧', to: '情侣' },
            { keyword: '结为道侣', from: '暧昧', to: '情侣' },
            { keyword: '敌人', from: '认识', to: '敌对' },
            { keyword: '仇人', from: '认识', to: '敌对' },
            { keyword: '决裂', from: '朋友', to: '敌对' },
            { keyword: '反目', from: '朋友', to: '敌对' },
            { keyword: '和好', from: '敌对', to: '朋友' },
            { keyword: '和解', from: '敌对', to: '朋友' },
            { keyword: '原谅', from: '敌对', to: '朋友' }
        ];

        // AR77 缺陷 293：旧实现取关键词前后 120 字窗口，只要窗口里同时出现 A 和 B
        // 就记一条关系变化——两个角色同处一个对话场景就会命中「喜欢/在一起」，
        // 于是报告里满屏「暧昧→情侣」（实测 30 条关系深度里 29 条出现该噪声，
        // 包括 孟俊↔孟忻、纪宁↔余薇、夏皇↔吕洞宾 这些毫无恋人证据的配对）。
        //
        // 判据收紧为与 detectRelationType 一致的**句子 + 紧邻**：
        //   1) 不跨句末标点（只取 keyword 所在句）；
        //   2) 句子同时含 A、B；
        //   3) keyword 与 A、B 各自间隔 ≤ HISTORY_MAX_GAP 个字符且中间无句读。
        const SENTENCE_BOUND = /[。！？；\n]/;
        const GAP_PUNCT = /[。！？；，,、\n]/;
        const HISTORY_MAX_GAP = 10;
        const nearestGap = (sentence: string, name: string, kwIdx: number, otherName: string): number => {
            let best = Infinity;
            // AR77 缺陷 306：`name` 若是 `otherName` 的子串（老祖 ⊂ 菩提老祖），
            // 先把 otherName 的出现抹掉，避免把对方名字的一部分算成自己的位置。
            const cleaned = otherName.includes(name)
                ? sentence.split(otherName).join('\u0000'.repeat(otherName.length))
                : sentence;
            let p = 0;
            while ((p = cleaned.indexOf(name, p)) !== -1) {
                const lo = Math.min(kwIdx, p);
                const hi = Math.max(kwIdx, p);
                let blocked = false;
                for (let k = lo; k < hi; k++) {
                    if (GAP_PUNCT.test(cleaned[k])) { blocked = true; break; }
                }
                if (!blocked && hi - lo < best) best = hi - lo;
                p += name.length;
            }
            return best;
        };

        for (const { keyword, from, to } of changeEvents) {
            let idx = 0;
            while ((idx = text.indexOf(keyword, idx)) !== -1) {
                let start = idx;
                while (start > 0 && !SENTENCE_BOUND.test(text[start - 1])) start -= 1;
                let end = idx + keyword.length;
                while (end < text.length && !SENTENCE_BOUND.test(text[end])) end += 1;
                const sentence = text.slice(start, end);
                const hasA = this.containsNameOutsideOther(sentence, nameA, nameB);
                const hasB = this.containsNameOutsideOther(sentence, nameB, nameA);
                if (hasA && hasB) {
                    const kwIdx = idx - start;
                    const gapA = nearestGap(sentence, nameA, kwIdx, nameB);
                    const gapB = nearestGap(sentence, nameB, kwIdx, nameA);
                    if (gapA <= HISTORY_MAX_GAP && gapB <= HISTORY_MAX_GAP) {
                        history.push({
                            position: this.clamp01(idx / totalLength),
                            fromType: from,
                            toType: to,
                            event: sentence.trim()
                        });
                        break;
                    }
                }
                idx += keyword.length;
            }
        }

        return history.sort((a, b) => a.position - b.position).slice(0, 5);
    }

    private extractKeyRelationEvents(text: string, nameA: string, nameB: string, totalLength: number): string[] {
        // AR77 缺陷 300：旧实现取 nameA 前后 150 字窗口，要求窗口内出现 nameB，
        // 再用 extractSentence 抽出含 nameA 的那一句——**从不检查句子本身是否含 nameB**。
        // 实测 146 条关键事件里只有 20 条真正同时含两个角色名（13.7%），
        // 其余都是单角色句子；且 extractSentence 允许以引号/句读起头，
        // 58/146 条以 `”` 等残片开头。
        //
        // 收紧：只取**句子级**（不跨句末标点）、**同句同时含 nameA 与 nameB** 的句子，
        // 去掉开头标点/引号残片，去重，最多 5 条。
        const events: string[] = [];
        const SENTENCE_BOUND = /[。！？；\n]/;
        const LEADING_JUNK = /^[”’"'‘“。，,、；;：:！？!?\s]+/;

        let idx = 0;
        while ((idx = text.indexOf(nameA, idx)) !== -1 && events.length < 5) {
            let start = idx;
            while (start > 0 && !SENTENCE_BOUND.test(text[start - 1])) start -= 1;
            let end = idx + nameA.length;
            while (end < text.length && !SENTENCE_BOUND.test(text[end])) end += 1;
            const sentence = text.slice(start, end).replace(LEADING_JUNK, '').trim();
            idx += nameA.length;

            if (!this.containsNameOutsideOther(sentence, nameB, nameA)) continue;
            if (!this.containsNameOutsideOther(sentence, nameA, nameB)) continue;
            if (sentence.length <= 10) continue;
            if (events.some(e => e === sentence)) continue;
            events.push(sentence);
        }

        return events.slice(0, 5);
    }

    private calculateNetworkStats(characters: Character[], relations: CharacterRelation[]): RelationshipNetworkStats {
        const n = characters.length;
        if (n <= 1) {
            return {
                protagonistCentrality: 0,
                networkDensity: 0,
                hubCharacters: [],
                averageDegree: 0
            };
        }

        // AR77 缺陷 268：度统计必须**只算两端都存在的边**。
        //
        // 旧实现 `degreeMap.set(rel.fromId, ...)` 会给不存在的 id 建条目，
        // 于是 `sortedByDegree` 能捞出「孔至尊」这种已不在角色表里的名字，
        // 报告「关键枢纽」于是写出了一个不存在的角色。
        //
        // 实测（2026-12-14）：2296 条关系里 1035 条孤儿边，
        // 关键枢纽输出「余薇、孔至尊、白衣纪宁」——孔至尊不在角色表。
        const degreeMap = new Map<string, number>();
        for (const char of characters) {
            degreeMap.set(char.id, 0);
        }
        let edgeCount = 0;
        for (const rel of relations) {
            // 两端都必须是真实角色
            if (!degreeMap.has(rel.fromId) || !degreeMap.has(rel.toId)) continue;
            degreeMap.set(rel.fromId, (degreeMap.get(rel.fromId) || 0) + 1);
            degreeMap.set(rel.toId, (degreeMap.get(rel.toId) || 0) + 1);
            edgeCount += 1;
        }

        const totalDegree = Array.from(degreeMap.values()).reduce((s, d) => s + d, 0);
        const averageDegree = this.round2(totalDegree / n);

        const maxPossibleEdges = n * (n - 1) / 2;
        const networkDensity = this.round2((edgeCount / maxPossibleEdges) * 100);

        const protagonist = characters.find(c => c.role === 'protagonist');
        const protagDegree = protagonist ? degreeMap.get(protagonist.id) || 0 : 0;
        const protagonistCentrality = this.round2((protagDegree / (n - 1)) * 100);

        const sortedByDegree = Array.from(degreeMap.entries())
            .sort((a, b) => b[1] - a[1])
            .slice(0, 3);
        const hubCharacters = sortedByDegree
            .map(([id]) => {
                const char = characters.find(c => c.id === id);
                return char?.name || id;
            })
            .filter(Boolean);

        return {
            protagonistCentrality,
            networkDensity,
            hubCharacters,
            averageDegree
        };
    }

    /**
     * analyzeNetworkCentrality 方法。
     * @param text - 文本内容
     * @param paragraphs - 参数值
     * @param characters - 参数值
      * @returns CharacterNetworkResult 实例
     */
    async analyzeNetworkCentrality(
        text: string,
        paragraphs: string[],
        characters: Character[]
    ): Promise<CharacterNetworkResult> {
        const empty: CharacterNetworkResult = {
            nodes: [],
            edges: [],
            centrality: [],
            communities: [],
            networkDensity: 0,
            avgPathLength: 0,
            description: '角色不足，无法构建网络'
        };
        if (characters.length < 2) return empty;

        const names = characters.map(c => c.name);
        const nameSet = new Set(names);
        const adjacency = this.buildCooccurrenceAdjacency(paragraphs, names, nameSet);
        await yieldToUI();

        const n = names.length;
        const degreeCentrality = this.calculateDegreeCentrality(adjacency, names, n);
        await yieldToUI();
        const closenessCentrality = this.calculateClosenessCentrality(adjacency, names, n);
        await yieldToUI();
        const betweennessCentrality = this.calculateBetweennessCentrality(adjacency, names, n);
        await yieldToUI();
        const pagerank = this.calculatePageRank(adjacency, names, n);
        await yieldToUI();

        const pagerankEntries = names.map((name, i) => ({ name, value: pagerank[i] }));
        const sortedByPR = [...pagerankEntries].sort((a, b) => b.value - a.value);
        const topPrName = sortedByPR.length > 0 ? sortedByPR[0].name : '';

        const centrality: CharacterNetworkCentrality[] = names.map((name, i) => {
            const deg = degreeCentrality[i];
            const pr = pagerank[i];
            const role = this.inferNetworkRole(name === topPrName, deg);
            return {
                characterName: name,
                degreeCentrality: this.round4(deg),
                closenessCentrality: this.round4(closenessCentrality[i]),
                betweennessCentrality: this.round4(betweennessCentrality[i]),
                pagerank: this.round4(pr),
                role
            };
        });

        const edges: CharacterNetworkResult['edges'] = [];
        for (let i = 0; i < n; i++) {
            for (let j = i + 1; j < n; j++) {
                const w = adjacency[i][j];
                if (w > 0) {
                    edges.push({ source: names[i], target: names[j], weight: w });
                }
            }
        }

        const communities = this.detectCommunities(adjacency, names);
        const networkDensity = this.calculateNetworkDensity(adjacency, n);
        const avgPathLength = this.calculateAvgPathLength(adjacency, names, n);

        const description = this.buildNetworkDescription(centrality, networkDensity, avgPathLength, communities);

        return {
            nodes: names,
            edges,
            centrality,
            communities,
            networkDensity: this.round4(networkDensity),
            avgPathLength: this.round2(avgPathLength),
            description
        };
    }

    private buildCooccurrenceAdjacency(
        paragraphs: string[],
        names: string[],
        nameSet: Set<string>
    ): number[][] {
        const n = names.length;
        const nameToIdx = new Map<string, number>();
        names.forEach((name, i) => nameToIdx.set(name, i));

        const adj: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));

        for (const para of paragraphs) {
            const present: number[] = [];
            for (let i = 0; i < n; i++) {
                if (para.includes(names[i])) {
                    present.push(i);
                }
            }
            if (present.length < 2) continue;
            for (let i = 0; i < present.length; i++) {
                for (let j = i + 1; j < present.length; j++) {
                    adj[present[i]][present[j]] += 1;
                    adj[present[j]][present[i]] += 1;
                }
            }
        }
        return adj;
    }

    private buildBinaryAdjacency(adjacency: number[][], n: number): number[][] {
        const bin: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
        for (let i = 0; i < n; i++) {
            for (let j = 0; j < n; j++) {
                if (i !== j && adjacency[i][j] > 0) {
                    bin[i][j] = 1;
                }
            }
        }
        return bin;
    }

    private calculateDegreeCentrality(adjacency: number[][], _names: string[], n: number): number[] {
        const result = new Array(n).fill(0);
        if (n <= 1) return result;
        const denom = n - 1;
        for (let i = 0; i < n; i++) {
            let degree = 0;
            for (let j = 0; j < n; j++) {
                if (i !== j && adjacency[i][j] > 0) degree++;
            }
            result[i] = degree / denom;
        }
        return result;
    }

    private bfsDistances(adjacency: number[][], start: number, n: number): number[] {
        const dist = new Array(n).fill(-1);
        dist[start] = 0;
        const queue: number[] = [start];
        let head = 0;
        while (head < queue.length) {
            const u = queue[head++];
            for (let v = 0; v < n; v++) {
                if (u !== v && adjacency[u][v] > 0 && dist[v] === -1) {
                    dist[v] = dist[u] + 1;
                    queue.push(v);
                }
            }
        }
        return dist;
    }

    private calculateClosenessCentrality(adjacency: number[][], _names: string[], n: number): number[] {
        const result = new Array(n).fill(0);
        if (n <= 1) return result;
        for (let i = 0; i < n; i++) {
            const dist = this.bfsDistances(adjacency, i, n);
            let sum = 0;
            let reachable = 0;
            for (let j = 0; j < n; j++) {
                if (i !== j && dist[j] > 0) {
                    sum += dist[j];
                    reachable++;
                }
            }
            if (sum > 0 && reachable > 0) {
                result[i] = (reachable) / sum;
                const normalizationFactor = reachable / (n - 1);
                result[i] *= normalizationFactor;
            } else {
                result[i] = 0;
            }
        }
        return result;
    }

    private calculateBetweennessCentrality(adjacency: number[][], _names: string[], n: number): number[] {
        const result = new Array(n).fill(0);
        if (n <= 2) return result;

        for (let s = 0; s < n; s++) {
            for (let t = 0; t < n; t++) {
                if (s === t) continue;
                const paths = this.findAllShortestPaths(adjacency, s, t, n);
                if (paths.length === 0) continue;
                const sigmaSt = paths.length;
                const onPathCount = new Array(n).fill(0);
                for (const path of paths) {
                    for (const node of path) {
                        if (node !== s && node !== t) {
                            onPathCount[node]++;
                        }
                    }
                }
                for (let v = 0; v < n; v++) {
                    if (v !== s && v !== t) {
                        result[v] += onPathCount[v] / sigmaSt;
                    }
                }
            }
        }

        const normFactor = 2 / ((n - 1) * (n - 2));
        for (let i = 0; i < n; i++) {
            result[i] *= normFactor;
            result[i] = this.clamp01(result[i]);
        }
        return result;
    }

    private findAllShortestPaths(adjacency: number[][], start: number, target: number, n: number): number[][] {
        const dist = new Array(n).fill(-1);
        dist[start] = 0;
        const queue: number[] = [start];
        let head = 0;
        while (head < queue.length) {
            const u = queue[head++];
            if (u === target) break;
            for (let v = 0; v < n; v++) {
                if (u !== v && adjacency[u][v] > 0 && dist[v] === -1) {
                    dist[v] = dist[u] + 1;
                    queue.push(v);
                }
            }
        }
        if (dist[target] === -1) return [];

        const paths: number[][] = [];
        const currentPath: number[] = [start];
        const dfs = (node: number, targetDist: number) => {
            if (node === target) {
                paths.push([...currentPath]);
                return;
            }
            for (let v = 0; v < n; v++) {
                if (v === node) continue;
                if (adjacency[node][v] > 0 && dist[v] === dist[node] + 1 && dist[v] <= targetDist) {
                    currentPath.push(v);
                    dfs(v, targetDist);
                    currentPath.pop();
                }
            }
        };
        dfs(start, dist[target]);
        return paths;
    }

    private calculatePageRank(adjacency: number[][], _names: string[], n: number): number[] {
        const result = new Array(n).fill(1 / n);
        if (n <= 1) return result;

        const outDegree = new Array(n).fill(0);
        for (let i = 0; i < n; i++) {
            for (let j = 0; j < n; j++) {
                if (i !== j && adjacency[i][j] > 0) outDegree[i]++;
            }
        }

        const d = 0.85;
        const maxIter = 100;
        const tolerance = 1e-6;

        for (let iter = 0; iter < maxIter; iter++) {
            const newPR = new Array(n).fill((1 - d) / n);
            for (let v = 0; v < n; v++) {
                let incoming = 0;
                for (let u = 0; u < n; u++) {
                    if (u === v) continue;
                    if (adjacency[u][v] > 0 && outDegree[u] > 0) {
                        incoming += result[u] / outDegree[u];
                    }
                }
                newPR[v] += d * incoming;
            }

            let diff = 0;
            for (let i = 0; i < n; i++) {
                diff += Math.abs(newPR[i] - result[i]);
            }
            for (let i = 0; i < n; i++) {
                result[i] = newPR[i];
            }
            if (diff < tolerance) break;
        }

        const sum = result.reduce((s, v) => s + v, 0);
        if (sum > 0) {
            for (let i = 0; i < n; i++) {
                result[i] = result[i] / sum;
            }
        }
        return result;
    }

    private inferNetworkRole(isTopPagerank: boolean, degreeCentrality: number): 'protagonist' | 'major' | 'supporting' | 'minor' {
        if (isTopPagerank) return 'protagonist';
        if (degreeCentrality > 0.5) return 'major';
        if (degreeCentrality >= 0.2) return 'supporting';
        return 'minor';
    }

    private detectCommunities(adjacency: number[][], names: string[]): Array<{ id: number; members: string[] }> {
        const n = names.length;
        const visited = new Array(n).fill(false);
        const communities: Array<{ id: number; members: string[] }> = [];
        let communityId = 0;

        for (let i = 0; i < n; i++) {
            if (visited[i]) continue;
            const members: number[] = [];
            const queue: number[] = [i];
            visited[i] = true;
            let head = 0;
            while (head < queue.length) {
                const u = queue[head++];
                members.push(u);
                for (let v = 0; v < n; v++) {
                    if (u !== v && !visited[v] && adjacency[u][v] > 0) {
                        visited[v] = true;
                        queue.push(v);
                    }
                }
            }
            communities.push({
                id: communityId++,
                members: members.map(idx => names[idx])
            });
        }
        return communities;
    }

    private calculateNetworkDensity(adjacency: number[][], n: number): number {
        if (n <= 1) return 0;
        const maxPossible = n * (n - 1) / 2;
        let actualEdges = 0;
        for (let i = 0; i < n; i++) {
            for (let j = i + 1; j < n; j++) {
                if (adjacency[i][j] > 0) actualEdges++;
            }
        }
        return actualEdges / maxPossible;
    }

    private calculateAvgPathLength(adjacency: number[][], _names: string[], n: number): number {
        if (n <= 1) return 0;
        let totalPathLength = 0;
        let pathCount = 0;
        for (let i = 0; i < n; i++) {
            const dist = this.bfsDistances(adjacency, i, n);
            for (let j = 0; j < n; j++) {
                if (i !== j && dist[j] > 0) {
                    totalPathLength += dist[j];
                    pathCount++;
                }
            }
        }
        return pathCount > 0 ? totalPathLength / pathCount : 0;
    }

    private buildNetworkDescription(
        centrality: CharacterNetworkCentrality[],
        density: number,
        avgPath: number,
        communities: Array<{ id: number; members: string[] }>
    ): string {
        if (centrality.length === 0) return '无角色网络数据';
        const sorted = [...centrality].sort((a, b) => b.pagerank - a.pagerank);
        const top = sorted[0];
        const communityCount = communities.length;
        const densityPct = (density * 100).toFixed(1);
        return `共 ${centrality.length} 个角色，${communityCount} 个社区，网络密度 ${densityPct}%，平均路径长度 ${avgPath.toFixed(2)}，核心角色：${top.characterName}（PageRank=${top.pagerank.toFixed(3)}）`;
    }

    private round4(n: number): number {
        return Math.round(n * 10000) / 10000;
    }

    /**
     * analyzeVoiceFingerprint 方法。
     * @param text - 文本内容
     * @param characters - 参数值
      * @returns VoiceFingerprintResult 实例
     */
    async analyzeVoiceFingerprint(
        text: string,
        characters: Character[]
    ): Promise<VoiceFingerprintResult> {
        const empty: VoiceFingerprintResult = {
            characters: [],
            distinctness: 0,
            description: '无角色对话数据'
        };
        if (characters.length === 0 || !text) return empty;

        const dialoguesByChar = new Map<string, string[]>();
        for (const char of characters) {
            dialoguesByChar.set(char.name, this.extractCharacterDialogues(text, char.name));
        }
        await yieldToUI();

        const fingerprints: VoiceFingerprint[] = [];
        for (const char of characters) {
            const dialogues = dialoguesByChar.get(char.name) || [];
            fingerprints.push(this.buildVoiceFingerprint(char.name, dialogues, dialoguesByChar));
            await yieldToUI();
        }

        const distinctness = this.calculateVoiceDistinctness(fingerprints);
        const description = this.buildVoiceDescription(fingerprints, distinctness);

        return {
            characters: fingerprints,
            distinctness: this.round2(distinctness),
            description
        };
    }

    /**
     * 过滤/归并角色后重算所有依赖角色名单的派生字段（AR77 缺陷 285）。
     *
     * ## 为什么必须重算
     *
     * 分段路径的 `combineCharacterResults` 用 `...results[results.length - 1]`
     * 直接继承「最后一个分块」的 `networkStats` / `networkCentrality` /
     * `relationDetails` / `voiceFingerprint`——这些字段从未聚合过。
     * 随后 `verifyCombinedCharacters` 又把角色表从 1159 过滤到 164，
     * 却不重算任何派生字段。实测 164 角色报告里：
     *
     * | 字段 | 实际值 | 说明 |
     * |---|---|---|
     * | relations | 2296（2143 条指向已删角色） | 过滤前的边 |
     * | character.relationships | 2712 个指向已删角色 | 同上 |
     * | relationDetails | 30 条（25 条孤儿，char_12 ↔ char_17 局部 id） | 最后一段的旧 id |
     * | networkCentrality | 26 个角色 | 最后一个分块单独算的 |
     * | hubCharacters | 余薇、孔至尊、白衣纪宁 | 过滤前算的 |
     * | stats.avgAppearancePerCharacter | 34.94 | 过滤前算的（实际 258.96） |
     *
     * ## 重算内容
     *
     * 1. `relations` 只保留两端都在角色表的边（去自环、去重）
     * 2. `character.relationships` 从存活 relations 重建（双向）
     * 3. `relationDetails` 按 weight 取前 30 条重新抽取
     * 4. `networkStats`（hub / density / degree）
     * 5. `networkCentrality`（全量重算）
     * 6. `voiceFingerprint`（全量重算）
     * 7. `importance` 按新 relationships 重算 relationshipCentrality / totalScore / tier
     * 8. `stats`（totalCharacters / mainCharacterCount / avgAppearancePerCharacter）
     *
     * @param text - 全文
     * @param result - 过滤/归并后的结果
     * @param options - 可选项：minAppearances 为全文重数后的频次门槛（AR77 缺陷 332）
     * @returns 派生字段全部与角色表一致的新结果
     */
    async reconcileDerivedFields(
        text: string,
        result: CharacterAnalysisResult,
        options?: { minAppearances?: number },
    ): Promise<CharacterAnalysisResult> {
        const characters = result.characters ?? [];
        if (characters.length === 0) return result;

        // AR77 缺陷 314：句级派生字段（关系历史/keyEvents/关系图重建/性别）同样
        // 不能把「章节目录 第X章 …」目录行当成正文句（实测它被当成 纪宁↔余薇 的证据句）。
        text = blankChapterTitleLines(text);
        const totalLength = Math.max(1, text.length);

        // 0a. AR77 缺陷 296：分段拆解时每段的 firstAppearance/lastAppearance 是
        // **块内局部比例**（0–1）。这里用全文 indexOf/lastIndexOf（含别名）兜底重算。
        for (const c of characters) {
            const names = [c.name, ...(c.aliases ?? [])].filter(Boolean);
            let first = -1;
            let last = -1;
            for (const n of names) {
                const f = text.indexOf(n);
                if (f !== -1 && (first === -1 || f < first)) first = f;
                const l = text.lastIndexOf(n);
                if (l !== -1 && l > last) last = l;
            }
            if (first >= 0) c.firstAppearance = this.clamp01(first / totalLength);
            if (last >= 0) c.lastAppearance = this.clamp01(last / totalLength);
        }

        // 0b. AR77 缺陷 302/303/306/308：分段统计的计数（出场/提及/对话/视角/关键事件）
        // 只统计「进了该段候选池」的名字，且性别按 ±50 字窗口乱数。
        // 在 reconcile 里用**全文**一次性重数 + 重判性别；同时做「名字包含关系」
        // 清理：若短名的出现**绝大多数**落在更长角色名区间内，合并进长名。
        this.recountCharacterCountsFromFullText(text, characters);
        // AR77 缺陷 308：全文里一次都没匹配到的名字（长名被更短/并列名在正则交替中
        // 「吃」掉，如 `波万月` 先匹配掉 `波万月尊主` 里的字符）必须剔除——
        // 否则报告里出现「0 次出场却有弧光/关系」的幽灵角色。
        const beforeZeroDrop = characters.length;
        const nonZero = characters.filter(c => Number(c.appearanceCount ?? 0) > 0);
        if (nonZero.length > 0 && nonZero.length < beforeZeroDrop) {
            const zeroNames = characters
                .filter(c => Number(c.appearanceCount ?? 0) <= 0)
                .map(c => c.name);
            log.warn(
                `[CharacterDeconstructor] 全文零次匹配角色剔除 ${beforeZeroDrop - nonZero.length} 个：`
                + zeroNames.slice(0, 10).join('、'),
            );
            characters.length = 0;
            characters.push(...nonZero);
        }
        // AR77 缺陷 332：频次门槛在 reconcile **内部**（派生字段之前）执行。
        // 旧实现（缺陷 324）在 reconcile 之后才过滤 <5 的角色——但此时
        // networkCentrality / networkStats / relationDetails / hubCharacters
        // 已经按「含将被剔除角色」的名单算完，过滤后这些派生字段仍残留被删角色
        //（探针 r82/r83 实测：过滤后 networkCentrality.nodes 仍含被删名字）。
        // 这里在重数之后、性别/关系/中心度之前先剔除低次角色，派生字段天然一致。
        // 默认不启用（options.minAppearances 未传时保持原语义，兼容单测/单块路径）。
        const minAppearances = Math.max(0, Number(options?.minAppearances ?? 0));
        if (minAppearances > 1 && characters.length > 0) {
            const kept = characters.filter(c => Number(c.appearanceCount ?? 0) >= minAppearances);
            if (kept.length > 0 && kept.length < characters.length) {
                const droppedNames = characters
                    .filter(c => !kept.includes(c))
                    .map(c => `${c.name}(${c.appearanceCount ?? 0})`);
                log.warn(
                    `[CharacterDeconstructor] 频次门槛过滤（< ${minAppearances} 次）：`
                    + `${characters.length} → ${kept.length}（${droppedNames.slice(0, 10).join('、')}）`,
                );
                characters.length = 0;
                characters.push(...kept);
            }
        }
        this.recomputeGendersFromFullText(text, characters);
        const removedIdRemap = this.dropSubstringDuplicateCharacters(text, characters);

        // 包含关系清理可能删除角色条目：byId/idSet 必须在 0b 之后重建；
        // 同时把 relations 中指向被删短名的边改挂到目标长名（AR77 缺陷 306）。
        const byId = new Map(characters.map(c => [c.id, c]));
        const idSet = new Set(byId.keys());
        let relationsList = result.relations ?? [];
        if (removedIdRemap.size > 0) {
            relationsList = relationsList.map(r => ({
                ...r,
                fromId: removedIdRemap.get(r.fromId) ?? r.fromId,
                toId: removedIdRemap.get(r.toId) ?? r.toId,
            }));
        }

        // 1. relations: 只留两端都在角色表的边；自环丢弃。
        // AR77 缺陷 291：按**无向对**合并（A↔B 与 B↔A 是同一条关系），
        // 同一对只留一条边；类型优先具体关系（非「互动」）；权重封顶 1。
        const pairKeyOf = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);
        const byPair = new Map<string, CharacterRelation>();
        for (const r of relationsList) {
            if (!idSet.has(r.fromId) || !idSet.has(r.toId)) continue;
            if (r.fromId === r.toId) continue;
            const key = pairKeyOf(r.fromId, r.toId);
            const weight = Math.min(1, Math.max(0, Number(r.weight ?? 0)));
            const prev = byPair.get(key);
            if (!prev) {
                byPair.set(key, { ...r, weight });
            } else {
                if (prev.type === '互动' && r.type !== '互动') prev.type = r.type;
                prev.weight = Math.min(1, Math.max(prev.weight ?? 0, weight));
            }
        }
        const oldRelations: CharacterRelation[] = Array.from(byPair.values());

        // 1b. AR77 缺陷 298/312/313：分段合并只留下「各段内看得见」的旧边（161 角色 99 条、
        // 88 人零关系、补发现 38 人全孤立），只重算旧边权重永远补不回缺失边。
        // 298 曾用单向 calculateRelationStrength 重算旧边权重（封顶 1 → 0.009–0.811），
        // 但主角色排在数组首位时把 纪宁↔余薇 压到 0.19（反方向 0.71）且补不出缺失边。
        // 现改为 rebuildRelationsFromFullText：全文重建关系图（句级共现 + 双向对称强度；
        // 旧边的具体关系类型保留）。
        const liveRelations: CharacterRelation[] = this.rebuildRelationsFromFullText(
            text,
            characters,
            oldRelations,
        );

        // 2. character.relationships: 从存活 relations 重建（双向）
        for (const c of characters) c.relationships = [];
        for (const r of liveRelations) {
            const a = byId.get(r.fromId)!;
            const b = byId.get(r.toId)!;
            if (!a.relationships.some(x => x.targetId === b.id && x.type === r.type)) {
                a.relationships.push({ targetId: b.id, targetName: b.name, type: r.type });
            }
            if (!b.relationships.some(x => x.targetId === a.id && x.type === r.type)) {
                b.relationships.push({ targetId: a.id, targetName: a.name, type: r.type });
            }
        }

        // 3. relationDetails: 前 30 条重抽
        const relationDetails: CharacterRelationDetail[] = [];
        const topRelations = [...liveRelations]
            .sort((x, y) => (y.weight ?? 0) - (x.weight ?? 0))
            .slice(0, 30);
        for (const r of topRelations) {
            const a = byId.get(r.fromId)!;
            const b = byId.get(r.toId)!;
            relationDetails.push({
                fromId: a.id,
                toId: b.id,
                type: r.type,
                strength: this.round2((r.weight ?? 0) * 100),
                history: this.extractRelationHistory(text, a.name, b.name, totalLength),
                keyEvents: this.extractKeyRelationEvents(text, a.name, b.name, totalLength),
            });
            await yieldToUI();
        }
        relationDetails.sort((x, y) => y.strength - x.strength);

        // 4. networkStats
        const networkStats = this.calculateNetworkStats(characters, liveRelations);

        // 4b. AR77 缺陷 289：role 按过滤后的新名单全局重算。
        // 旧实现只重算 relations/importance，role 仍沿用 combine 时（过滤前）的标签；
        // 过滤/别名归并后名单与出场次数已变（别名计数累加到主名），role 与其余派生
        // 字段口径不一致。口径与 IncrementalResultAggregator 共享（shared/character-scoring）：
        // 对数刻度得分最高者唯一 protagonist，其余按阈值分档（AR77 缺陷 292 改对数）。
        this.recomputeRolesForReconciledList(characters);

        // 4c. AR77 缺陷 299：antagonist 在 combine 的全局重算里被覆盖成
        // deuteragonist/supporting（分段路径 139 角色 0 个 antagonist）。
        // 在全文上按句子级判据重标反派。
        const protagonist = characters.find(c => c.role === 'protagonist');
        if (protagonist) {
            for (const c of characters) {
                if (c.id === protagonist.id) continue;
                if (this.hasNegativeRelationWithMain(text, c.name, protagonist.name)) {
                    c.role = 'antagonist';
                }
            }
        }

        // 4d. AR77 缺陷 296/297/317：成长阶段、弧光节点、时间线在分段路径里是
        // **块内局部坐标**（且 growthStages 跨段直接拼接：纪宁 464 条、全量 1206 条）。
        // 用全文重算这三组叙事字段（实测 ~16s，远小于 watchdog 15 分钟）。
        // 317：补发现角色（discovered_*）加入时 abilities/appearance/background 全为空
        //（实测 40/40 三个字段都空），此处统一用全文补齐——分段角色也顺带按新口径重算
        //（316 的能力归属修复只对 analyze 路径生效，reconcile 后的名单必须同一口径）。
        const rosterNames = characters.flatMap(c => [c.name, ...(c.aliases ?? [])]);
        for (const c of characters) {
            c.growthStages = this.extractGrowthStages(text, c.name, totalLength);
            c.abilities = this.extractAbilities(text, c.name, rosterNames);
            c.appearance = this.extractAppearance(text, c.name);
            c.background = this.extractBackground(text, c.name);
        }
        this.analyzeCharacterArcs(text, characters, totalLength);
        this.buildCharacterTimelines(text, characters, totalLength);

        // 5. networkCentrality（全量重算）
        const paragraphs = this.splitParagraphs(text);
        const networkCentrality = await this.analyzeNetworkCentrality(text, paragraphs, characters);

        // 6. voiceFingerprint（全量重算）
        const voiceFingerprint = await this.analyzeVoiceFingerprint(text, characters);

        // 7. importance: 按新 relationships 重算（AR77 缺陷 292 起与聚合器共享对数刻度）
        const topsWithRelations = computeCharacterScoreTops(characters);
        for (const c of characters) {
            c.importance = computeCharacterImportanceScores(c, topsWithRelations);
        }

        // 8. stats
        // AR77 缺陷 320：补发现角色是 push 到数组末尾的（出场 3058 的北冥排在
        // 出场 6 的白角后面，firstOutOfOrder=7），名单顺序与出场次数脱节。
        // 统一按出场次数降序重排（角色 id 不变，relations 按 id 引用不受影响）。
        characters.sort((a, b) => Number(b.appearanceCount ?? 0) - Number(a.appearanceCount ?? 0));
        const stats = this.calculateStats(characters);

        return {
            ...result,
            characters,
            mainCharacter: characters.find(c => c.role === 'protagonist') ?? result.mainCharacter,
            relations: liveRelations,
            relationDetails,
            networkStats,
            networkCentrality,
            voiceFingerprint,
            stats,
        };
    }

    /**
     * 按过滤后的名单重算角色定位（AR77 缺陷 289）。
     *
     * 口径与 `IncrementalResultAggregator.recomputeRolesFromGlobalStats` 相同：
     * 出场/对话/视角/关键事件加权得分最高者为唯一 protagonist，其余
     * >=0.35 deuteragonist、>=0.1 supporting、否则 minor。
     *
     * @param characters - 过滤/归并后的角色表（原地修改）
     * @returns 无
     */
    private recomputeRolesForReconciledList(characters: Character[]): void {
        if (characters.length === 0) return;
        // AR77 缺陷 292：对数刻度（shared/character-scoring），与聚合器同口径
        const tops = computeCharacterScoreTops(characters);

        let bestIdx = 0;
        let bestScore = -Infinity;
        for (let i = 0; i < characters.length; i++) {
            const c = characters[i];
            const globalScore = computeCharacterRoleScore(c, tops);
            c.role = roleFromScore(globalScore);

            if (globalScore > bestScore) {
                bestScore = globalScore;
                bestIdx = i;
            }
        }
        characters.forEach((c, i) => {
            if (i === bestIdx) c.role = 'protagonist';
            else if (c.role === 'protagonist') c.role = 'deuteragonist';
        });
    }

    /**
     * 合并后对「互动」边补一次 LLM 关系类型复核（AR77 缺陷 290）。
     *
     * ## 为什么需要
     *
     * 分段拆解时每个分块都跑 analyzeRelations()，但分块统计走 Worker
     * （bundle 不含 llmEnhancer），LLM 关系判定整段被跳过 → 落库的 129 条关系中
     * **125 条是规则兜底的「互动」**（实测《莽荒纪》146 角色报告）。
     * 单块路径 analyzeRelations() 有 LLM，分段路径没有——两条路径口径不一致。
     *
     * ## 做法
     *
     * 对权重最高的前 80 条「互动」边，用**均匀采样**的共现句（而不是最早的
     * 2 句）重建上下文，调用 LLMEnhancer.classifyRelationsWithLLM；高于阈值
     * 且不是「互动」的结果写回 relations / character.relationships / relationDetails。
     *
     * @param text - 全文
     * @param result - 合并/过滤后的角色结果
     * @param enhancer - LLM 增强器（省略时用实例自带的）
     * @returns 关系类型复核后的结果
     */
    async refineRelationTypesWithLLM(
        text: string,
        result: CharacterAnalysisResult,
        enhancer?: LLMEnhancer,
    ): Promise<CharacterAnalysisResult> {
        const llm = enhancer ?? this.llmEnhancer;
        const characters = result.characters ?? [];
        const relations = result.relations ?? [];
        if (!llm || characters.length < 2 || relations.length === 0) return result;

        const byId = new Map(characters.map(c => [c.id, c]));
        // AR77 缺陷 304：不再只复核「互动」边——规则判定的具体类型同样可能错
        //（实测 纪宁↔余薇 被判「师兄」、纪宁↔九莲「师兄」，LLM 复核为「恋人 0.95」）。
        // 全部两端存活的边都送审，让 LLM 有权威正规则关系；置信度阈值区分升级/改判。
        const verifiable = relations.filter(
            r => byId.has(r.fromId) && byId.has(r.toId),
        );
        if (verifiable.length === 0) return result;

        // AR77 缺陷 315：全文重建后关系图约 300 条边，旧上限 80 会把主角的多数边
        // 永远挡在送审之外（rank 99 的 纪宁↔纪一川、rank 133 的 纪宁↔夏皇）。
        // AR77 缺陷 325：重建后关系图 464 条边，上限 200 仍漏掉 264 条非主角边
        //（实测 464 条里 407 条是「互动」，具体类型 60 条全来自主角边）。
        // 改为 500 覆盖全量，主角边仍优先。
        // 成本：464 对 / 16 批 = 29 批 / 并发 4 ≈ 8 波（约 50–70s），可接受。
        const MAX_LLM_RELATION_PAIRS = 500;
        const mainId = characters.find(c => c.role === 'protagonist')?.id ?? characters[0]?.id;
        const touchesMain = (r: CharacterRelation): number =>
            (r.fromId === mainId || r.toId === mainId ? 1 : 0);
        const candidates = verifiable
            .slice()
            .sort((a, b) => (touchesMain(b) - touchesMain(a)) || ((b.weight ?? 0) - (a.weight ?? 0)))
            .slice(0, MAX_LLM_RELATION_PAIRS);

        // 预计算出现位置，供均匀采样上下文
        const positionsCache = new Map<string, number[]>();
        const positionsOf = (name: string): number[] => {
            let cached = positionsCache.get(name);
            if (cached) return cached;
            const out: number[] = [];
            let idx = 0;
            while ((idx = text.indexOf(name, idx)) !== -1) {
                out.push(idx);
                idx += name.length;
            }
            positionsCache.set(name, out);
            return out;
        };

        const pairContexts = candidates.map(r => {
            const a = byId.get(r.fromId)!;
            const b = byId.get(r.toId)!;
            return this.collectPairContextsEvenly(text, a.name, b.name, positionsOf, 3);
        });

        try {
            const judged = await llm.classifyRelationsWithLLM(
                candidates.map((r, idx) => ({
                    a: byId.get(r.fromId)!.name,
                    b: byId.get(r.toId)!.name,
                    contexts: pairContexts[idx],
                })),
            );
            // 2027-01-02 多信号准入（不再单靠 0.3 置信度阈值）：
            // confidence × 0.6 + (关系权重/共现频次代理) × 0.25 + 一致性 0.15；
            // 硬下限 0.25、综合门槛 0.3（VERDICT_THRESHOLDS.relation）。
            const upgraded = new Map<number, string>();
            const demotedToInteraction = new Map<number, true>();
            for (const [idx, value] of judged) {
                if (!value.relation) continue;
                const relWeight = Number((candidates[idx] as { weight?: number } | undefined)?.weight ?? 0) || 0;
                const mentions = Math.round(Math.max(0, relWeight) * 100);
                if (!admitVerdict('relation', { confidence: value.confidence, mentions, snippets: 3 }).admitted) continue;
                // AR77 缺陷 304：LLM 判定为「互动」也要生效——规则版可能误判成具体关系
                if (value.relation === '互动') {
                    if (candidates[idx] && candidates[idx].type !== '互动') demotedToInteraction.set(idx, true);
                    continue;
                }
                upgraded.set(idx, value.relation);
            }
            if (upgraded.size === 0 && demotedToInteraction.size === 0) {
                log.info(
                    `[CharacterDeconstructor] 合并后关系复核：${candidates.length} 对判完，无类型变化`,
                );
                return result;
            }

            // 用无向对 key 写回类型（含「改判为互动」）
            const pairKeyOf = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);
            const typeByPair = new Map<string, string>();
            candidates.forEach((r, idx) => {
                const t = upgraded.get(idx);
                if (t) typeByPair.set(pairKeyOf(r.fromId, r.toId), t);
                else if (demotedToInteraction.get(idx)) typeByPair.set(pairKeyOf(r.fromId, r.toId), '互动');
            });
            const newRelations = relations.map(r => {
                const t = typeByPair.get(pairKeyOf(r.fromId, r.toId));
                return t && t !== r.type ? { ...r, type: t } : r;
            });

            // 同步 character.relationships 与 relationDetails 的类型
            const newCharacters = characters.map(c => {
                if (!Array.isArray(c.relationships)) return c;
                return {
                    ...c,
                    relationships: c.relationships.map(rel => {
                        const t = typeByPair.get(pairKeyOf(c.id, rel.targetId));
                        return t && t !== rel.type ? { ...rel, type: t } : rel;
                    }),
                };
            });
            const newRelationDetails = Array.isArray(result.relationDetails)
                ? result.relationDetails.map(d => {
                    const t = typeByPair.get(pairKeyOf(d.fromId, d.toId));
                    return t && t !== d.type ? { ...d, type: t } : d;
                })
                : result.relationDetails;

            log.info(
                `[CharacterDeconstructor] 合并后关系复核：${candidates.length} 对送审，`
                + `${upgraded.size} 对明确关系、${demotedToInteraction.size} 对改判互动`
                + `（${Array.from(upgraded.values()).slice(0, 6).join('、')}）`,
            );

            return {
                ...result,
                characters: newCharacters,
                relations: newRelations,
                relationDetails: newRelationDetails,
            };
        } catch (e) {
            log.warn('[CharacterDeconstructor] 合并后关系复核失败，保留规则关系类型:', e);
            return result;
        }
    }

    /**
     * 用 LLM 复核角色性格标签（AR77 缺陷 305）。
     *
     * 统计版性格来自 5 条 behaviorTraits 的段落命中（单字「怒」→ 易怒），
     * 《莽荒纪》148 角色只有 59 个有标签且几乎全是易怒/温和——用户要求
     * 「不用词表拍板，交给 LLM」。这里按证据句子让 LLM 归纳 2–4 个标签。
     *
     * @param text - 全文
     * @param result - 角色分析结果
     * @param enhancer - LLM 增强器
     * @returns 性格复核后的结果
     */
    async refinePersonalitiesWithLLM(
        text: string,
        result: CharacterAnalysisResult,
        enhancer?: LLMEnhancer,
    ): Promise<CharacterAnalysisResult> {
        const llm = enhancer ?? this.llmEnhancer;
        const characters = result.characters ?? [];
        if (!llm || characters.length === 0) return result;
        if (typeof llm.verifyPersonalityWithLLM !== 'function') return result;

        try {
            // AR77 缺陷 319/320：旧上限 100 只覆盖高频段（172 人里 72 人不送审，
            // 保留「易怒/温和」统计标签）；且旧实现把 LLM 标签与旧统计标签**合并**，
            // 实测 49 人同时带「易怒/温和/开朗」和 LLM 标签。改为全量送审 + 替换。
            const MAX_PERSONALITY_REVIEW = 300;
            // 优先送审有出场次数的高频角色，未送审的保留统计标签
            const ranked = characters
                .slice()
                .sort((a, b) => (b.appearanceCount ?? 0) - (a.appearanceCount ?? 0));
            const targets = ranked.slice(0, MAX_PERSONALITY_REVIEW);
            const evidence = extractCandidateEvidence(
                text,
                targets.map(c => c.name),
                { maxSnippets: 3, maxSnippetChars: 100 },
            );
            const judged = await llm.verifyPersonalityWithLLM(
                evidence.map(e => ({ name: e.name, snippets: e.snippets })),
            );
            if (judged.size === 0) return result;
            let changed = 0;
            let cleared = 0;
            // AR77 缺陷 322：旧实现「LLM 空标签 / 低置信 → 保留统计标签」，
            // 于是 8 个角色（夏皇/苏尤姬/北山百微/鸿然至尊/龙鲸/罗奕/夏芒紫山/石九）
            // 继续带着「易怒/温和/开朗」这类 5 条 behaviorTraits 单字命中的旧标签；
            // 弧光 initialState/finalState.personality 也还是旧统计标签（55 人）。
            // 现在：只要 LLM 对该角色有结论（judged.has），空标签或低置信一律**清空**
            // 旧统计标签，并同步弧光；LLM 完全没返回的（未送审/漏答）才保留原值。
            const nextCharacters = characters.map(c => {
                const verdict = judged.get(c.name);
                if (!verdict) return c;
                const labels = verdict.personality
                    .map(tag => this.normalizeTraitText(tag))
                    .filter(tag => tag.length >= 2 && tag.length <= 8)
                    .slice(0, 4);
                // 2027-01-02 多信号准入：confidence + 出场频次 + 标签个数信号（>=4 硬下限、0.4 门槛）。
                const trusted = labels.length > 0 && admitVerdict('personality', {
                    confidence: verdict.confidence,
                    mentions: Number(c.appearanceCount ?? 0) || 0,
                    snippets: Math.min(3, labels.length),
                }).admitted;
                const merged = trusted ? Array.from(new Set(labels)).slice(0, 4) : [];
                const before = c.personality ?? [];
                // 弧光里的初始/最终性格同步为 LLM 定稿（或清空旧统计标签）
                const syncedArc = c.characterArc
                    ? {
                        ...c.characterArc,
                        initialState: { ...c.characterArc.initialState, personality: merged.slice(0, 5) },
                        finalState: { ...c.characterArc.finalState, personality: merged.slice(0, 5) },
                    }
                    : c.characterArc;
                const beforeArcInit = (c.characterArc?.initialState?.personality ?? []).join('|');
                const beforeArcFinal = (c.characterArc?.finalState?.personality ?? []).join('|');
                const arcChanged = c.characterArc
                    ? (beforeArcInit !== merged.slice(0, 5).join('|') || beforeArcFinal !== merged.slice(0, 5).join('|'))
                    : false;
                const charChanged = merged.join('|') !== before.join('|') || merged.length !== before.length;
                if (!charChanged && !arcChanged) return c;
                if (merged.length === 0 && before.length > 0) cleared += 1;
                changed += 1;
                return { ...c, personality: merged, characterArc: syncedArc };
            });
            if (changed === 0) return result;
            log.warn(`[CharacterDeconstructor] LLM 性格复核更新 ${changed} 个角色（其中清除旧统计标签 ${cleared} 个）`);
            const mainCharacter = result.mainCharacter
                ? (nextCharacters.find(c => c.id === result.mainCharacter!.id) ?? result.mainCharacter)
                : result.mainCharacter;
            return { ...result, characters: nextCharacters, mainCharacter };
        } catch (e) {
            log.warn('[CharacterDeconstructor] LLM 性格复核失败，保留统计结果:', e);
            return result;
        }
    }

    /**
     * 用 LLM 复核角色性别（AR77 缺陷 303）。
     *
     * 统计版（`recomputeGendersFromFullText`）按句子代词归属 + 称谓 + 字尾给出初判；
     * 这里把每个角色的 2–3 个真实句子片段送 LLM，按置信度覆盖统计值。
     * 失败时原样返回（不阻塞拆解）。
     *
     * @param text - 全文
     * @param result - 角色分析结果
     * @param enhancer - LLM 增强器
     * @returns 性别复核后的结果
     */
    async refineGendersWithLLM(
        text: string,
        result: CharacterAnalysisResult,
        enhancer?: LLMEnhancer,
    ): Promise<CharacterAnalysisResult> {
        const llm = enhancer ?? this.llmEnhancer;
        const characters = result.characters ?? [];
        if (!llm || characters.length === 0) return result;
        if (typeof llm.verifyGendersWithLLM !== 'function') return result;

        try {
            // AR77 缺陷 320：旧实现按数组顺序 slice(0, 120) 送审——reconcile 后
            // 补发现角色（出场 3058 的北冥等）排在 120 名之后，永远不送审。
            // 改为按出场次数降序 + 上限覆盖全量（300）。
            const MAX_GENDER_REVIEW = 300;
            const targets = characters
                .slice()
                .sort((a, b) => (b.appearanceCount ?? 0) - (a.appearanceCount ?? 0))
                .slice(0, MAX_GENDER_REVIEW);
            const evidence = extractCandidateEvidence(
                text,
                targets.map(c => c.name),
                { maxSnippets: 3, maxSnippetChars: 100 },
            );
            const items = evidence.map(e => ({ name: e.name, snippets: e.snippets }));
            const judged = await llm.verifyGendersWithLLM(items);
            if (judged.size === 0) return result;
            // 2027-01-02 多信号准入：confidence × 0.6 + 出场频次/证据句 × 0.25 + 统计一致性 × 0.15；
            // 硬下限 0.35、综合门槛 0.5（VERDICT_THRESHOLDS.gender）。统计已有性别时一致 → 加分。
            let changed = 0;
            const nextCharacters = characters.map(c => {
                const verdict = judged.get(c.name);
                if (!verdict) return c;
                const ruleAgrees = c.gender === verdict.gender ? true : undefined;
                const admittedGender = admitVerdict('gender', {
                    confidence: verdict.confidence,
                    mentions: Number(c.appearanceCount ?? 0) || 0,
                    snippets: 3,
                    ruleAgrees,
                }).admitted;
                if (!admittedGender) return c;
                // AR77 缺陷 309：LLM 判「unknown」不得覆盖统计已定下的 male/female。
                // 实测（158 角色重跑）：统计全文重判出 尉迟雪 female / 菩提 male /
                // 纪一川 male，LLM 看 3 句证据给 unknown（0.5+）又全部冲掉，
                // 造成 31 个 unknown 里 9 个是统计已确定的角色。
                // 规则：LLM 只做**改判**（male↔female）；unknown 只用于统计本来也是
                // unknown 的情况（无变化）。
                if (verdict.gender === 'unknown') return c;
                if (verdict.gender === c.gender) return c;
                changed += 1;
                return { ...c, gender: verdict.gender };
            });
            if (changed === 0) return result;
            log.warn(`[CharacterDeconstructor] LLM 性别复核修正 ${changed} 个角色`);
            const mainCharacter = result.mainCharacter
                ? (nextCharacters.find(c => c.id === result.mainCharacter!.id) ?? result.mainCharacter)
                : result.mainCharacter;
            return { ...result, characters: nextCharacters, mainCharacter };
        } catch (e) {
            log.warn('[CharacterDeconstructor] LLM 性别复核失败，保留统计结果:', e);
            return result;
        }
    }

    /**
     * 均匀采样两个角色的共现句（AR77 缺陷 290）。
     *
     * 旧 collectPairContexts 取「最早出现的 2 句」——对出场几千次的主角，
     * 最早共现句往往来自故事早期（还没确立关系），模型只能判「互动」。
     * 这里改用出现次数较少的一方作为锚点，把全部共现句**等距采样** 3 句，
     * 覆盖故事前中后期（实测 纪宁↔余薇 从「互动 0.3」变为「恋人 0.95」）。
     *
     * @param text - 全文
     * @param nameA - 角色 A
     * @param nameB - 角色 B
     * @param positionsOf - 名字 → 出现位置列表（缓存）
     * @param maxContexts - 最多返回句数
     * @returns 共现句片段（≤120 字/句）
     */
    private collectPairContextsEvenly(
        text: string,
        nameA: string,
        nameB: string,
        positionsOf: (name: string) => number[],
        maxContexts: number = 3,
    ): string[] {
        const posA = positionsOf(nameA);
        const posB = positionsOf(nameB);
        const anchorName = posA.length <= posB.length ? nameA : nameB;
        const otherName = anchorName === nameA ? nameB : nameA;
        const anchors = anchorName === nameA ? posA : posB;
        if (anchors.length === 0) return [];

        const SENT = /[。！？；\n]/;
        const seen = new Set<string>();
        // AR77 缺陷 325：旧实现纯均匀采样 3 句共现句——对高频主角对，抽到的
        // 往往是「纪宁和夏皇同时出现在场景里」的泛泛句子，LLM 只能判「互动」；
        // 实测 纪宁↔余薇 抽到「余薇看了眼纪宁 / 两人站在塔楼 / 纪宁吻余薇」→ 互动 0.35，
        // 而带关系词的句子（「妻子余薇」「道侣」）一给就判「恋人 0.95」。
        // AR77 缺陷 330：旧实现只按「关系词距两名都 ≤12 字」的布尔条件取首尾两句，
        // 结果 纪宁↔菩提 取到「菩提老祖门下大师兄…纪宁」（师兄 指大师兄不是纪宁）、
        // 「纪宁一家人…也就菩提」（家人 是纪宁的家人，不是菩提的），
        // 纪宁↔夏皇 取到「夏皇的生死兄弟——应龙道祖」（兄弟 是应龙道祖，不是纪宁）
        // → 关系类型反而退化（菩提 师父→互动、夏皇 敌人→互动）。
        // 现在：
        // 1) 关系词必须落在两个名字**之间**（句内跨度内）才算强证据，否则退回均匀采样；
        // 2) 按「关系词到两名的最大距离」升序排名（越紧越可信）；
        // 3) 优先取**不同类型**的关系词句（避免两句都是「师姐」），最多 2 句，剩余名额均匀补。
        const coSentences: string[] = [];
        const kwSentences: Array<{ s: string; keyword: string; group: string; gap: number }> = [];
        const RELATION_WORDS = [
            ...RELATION_KEYWORDS.flatMap(r => r.words),
            '妻子', '丈夫', '道侣', '儿子', '女儿', '救命之恩', '恩人', '结拜',
        ];
        for (const pos of anchors) {
            let start = pos;
            while (start > 0 && !SENT.test(text[start - 1])) start -= 1;
            let end = pos + anchorName.length;
            while (end < text.length && !SENT.test(text[end])) end += 1;
            const sentence = text.slice(start, Math.min(end + 1, text.length)).replace(/\s+/g, ' ').trim();
            if (sentence.length < 4 || !sentence.includes(otherName)) continue;
            if (seen.has(sentence)) continue;
            seen.add(sentence);
            const clipped = sentence.slice(0, 120);
            coSentences.push(clipped);
            const rel = this.relationKeywordBetween(sentence, nameA, nameB, RELATION_WORDS);
            if (rel) kwSentences.push({
                s: clipped,
                keyword: rel.keyword,
                group: this.relationGroupOf(rel.keyword),
                gap: rel.gap,
            });
        }
        if (coSentences.length <= maxContexts) return coSentences;
        const picked: string[] = [];
        const rankedKw = kwSentences.slice().sort((a, b) => a.gap - b.gap);
        // AR77 缺陷 335：按「关系语义组」去重，而不是按关键词字面——
        // 「师姐/师兄」同属同门组，两句都取同门会把「道侣/妻子」挤到第 3 句，
        // 实测 纪宁↔余薇 被 LLM 判成「师兄 0.82」而不是「恋人 0.95」。
        const usedGroups = new Set<string>();
        for (const item of rankedKw) {
            if (picked.length >= 2) break;
            if (usedGroups.has(item.group)) continue;
            if (picked.includes(item.s)) continue;
            usedGroups.add(item.group);
            picked.push(item.s);
        }
        // 不同类型不足 2 句时用剩余最强关系词句补齐
        for (const item of rankedKw) {
            if (picked.length >= 2) break;
            if (!picked.includes(item.s)) picked.push(item.s);
        }
        const remaining = Math.max(0, maxContexts - picked.length);
        if (remaining > 0) {
            const rest = coSentences.filter(s => !picked.includes(s));
            if (rest.length <= remaining) {
                picked.push(...rest);
            } else {
                for (let k = 0; k < remaining; k++) {
                    const idx = Math.round((k / Math.max(1, remaining - 1)) * (rest.length - 1));
                    picked.push(rest[idx]);
                }
            }
        }
        return picked.slice(0, maxContexts);
    }

    /**
     * 关系词是否落在两个名字之间，并返回紧密度（AR77 缺陷 330）。
     *
     * 关系词必须位于「较早名字的起点」到「较晚名字的终点」的跨度内，
     * 且距两名各 ≤12 字；取 `max(dA, dB)` 作为 gap（越小越紧密）。
     * 返回 null 表示没有强关系词证据（调用方退回均匀采样）。
     *
     * @param sentence - 候选句
     * @param nameA - 角色 A
     * @param nameB - 角色 B
     * @param relationWords - 关系词集合
     * @returns 命中的关系词与紧密度；无命中返回 null
     */
    private relationKeywordBetween(
        sentence: string,
        nameA: string,
        nameB: string,
        relationWords: string[],
    ): { keyword: string; gap: number } | null {
        const posA: number[] = [];
        const posB: number[] = [];
        let i = 0;
        while ((i = sentence.indexOf(nameA, i)) !== -1) { posA.push(i); i += nameA.length; }
        i = 0;
        while ((i = sentence.indexOf(nameB, i)) !== -1) { posB.push(i); i += nameB.length; }
        if (posA.length === 0 || posB.length === 0) return null;
        const spanStart = Math.min(...posA, ...posB);
        const spanEnd = Math.max(
            ...posA.map(p => p + nameA.length),
            ...posB.map(p => p + nameB.length),
        );
        let best: { keyword: string; gap: number } | null = null;
        for (const kw of relationWords) {
            let k = 0;
            while ((k = sentence.indexOf(kw, k)) !== -1) {
                const kEnd = k + kw.length;
                if (k >= spanStart && kEnd <= spanEnd) {
                    const dA = Math.min(...posA.map(p => Math.min(Math.abs(p - k), Math.abs(p - kEnd))));
                    const dB = Math.min(...posB.map(p => Math.min(Math.abs(p - k), Math.abs(p - kEnd))));
                    if (dA <= 12 && dB <= 12) {
                        const gap = Math.max(dA, dB);
                        if (!best || gap < best.gap) best = { keyword: kw, gap };
                    }
                }
                k += kw.length;
            }
        }
        return best;
    }

    /**
     * 关系词的语义组（AR77 缺陷 335）。
     *
     * 同一关系域的不同称呼字面不同但语义相同：师姐/师兄 都是同门，
     * 妻子/丈夫/道侣 都是恋人，父亲/母亲 都是亲子。按语义组去重，
     * 才能让「不同关系类型优先」真正生效。
     *
     * @param keyword - 关系词
     * @returns 语义组名
     */
    private relationGroupOf(keyword: string): string {
        for (const rel of RELATION_KEYWORDS) {
            if (rel.words.includes(keyword)) {
                if (rel.type === '父亲' || rel.type === '母亲') return '亲子';
                if (rel.type === '师父' || rel.type === '徒弟') return '师徒';
                if (rel.type === '师兄') return '同门';
                return rel.type;
            }
        }
        if (keyword === '妻子' || keyword === '丈夫' || keyword === '道侣') return '恋人';
        if (keyword === '儿子' || keyword === '女儿') return '亲子';
        if (keyword === '结拜') return '朋友';
        if (keyword === '救命之恩' || keyword === '恩人') return '亲人';
        return keyword;
    }

    /**
     * 句子中是否有关系词紧邻两个名字（AR77 缺陷 325，保留供旧调用/测试）。
     *
     * @param sentence - 候选句
     * @param nameA - 角色 A
     * @param nameB - 角色 B
     * @param relationWords - 关系词集合
     * @returns 是否命中
     */
    private sentenceRelatesNames(
        sentence: string,
        nameA: string,
        nameB: string,
        relationWords: string[],
    ): boolean {
        const posA: number[] = [];
        const posB: number[] = [];
        let i = 0;
        while ((i = sentence.indexOf(nameA, i)) !== -1) { posA.push(i); i += nameA.length; }
        i = 0;
        while ((i = sentence.indexOf(nameB, i)) !== -1) { posB.push(i); i += nameB.length; }
        if (posA.length === 0 || posB.length === 0) return false;
        for (const kw of relationWords) {
            let k = 0;
            while ((k = sentence.indexOf(kw, k)) !== -1) {
                const kEnd = k + kw.length;
                const nearA = posA.some(p => Math.abs(p - k) <= 12 || Math.abs(p - kEnd) <= 12);
                const nearB = posB.some(p => Math.abs(p - k) <= 12 || Math.abs(p - kEnd) <= 12);
                if (nearA && nearB) return true;
                k += kw.length;
            }
        }
        return false;
    }

    private extractCharacterDialogues(text: string, name: string): string[] {
        const dialogues: string[] = [];
        const patterns: RegExp[] = [
            new RegExp(`${this.escapeRegExp(name)}(?:${DIALOGUE_VERBS.join('|')})\\s*[“"]([^"”]+)[”"]`, 'g'),
            new RegExp(`[“"]([^"”]+)[”"]\\s*(?:，|,)?\\s*${this.escapeRegExp(name)}(?:${DIALOGUE_VERBS.join('|')})`, 'g'),
            new RegExp(`${this.escapeRegExp(name)}(?:${DIALOGUE_VERBS.join('|')})[：:]\\s*[“"]([^"”]+)[”"]`, 'g')
        ];

        for (const pattern of patterns) {
            let match;
            while ((match = pattern.exec(text)) !== null) {
                const content = match[1];
                if (content && content.length > 0 && content.length < 500) {
                    dialogues.push(content);
                }
            }
        }

        const unique = Array.from(new Set(dialogues));
        return unique.slice(0, 200);
    }

    private escapeRegExp(s: string): string {
        return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    private buildVoiceFingerprint(
        name: string,
        dialogues: string[],
        allDialogues: Map<string, string[]>
    ): VoiceFingerprint {
        const dialogueCount = dialogues.length;
        const totalLen = dialogues.reduce((s, d) => s + d.length, 0);
        const avgDialogueLength = dialogueCount > 0 ? this.round2(totalLen / dialogueCount) : 0;
        const vocabularyRichness = this.calculateTTR(dialogues);
        const toneWords = this.detectToneWords(dialogues);
        const sentencePattern = this.analyzeSentencePattern(dialogues);
        const otherDialogues: string[] = [];
        for (const [otherName, otherDials] of allDialogues.entries()) {
            if (otherName !== name) otherDialogues.push(...otherDials);
        }
        const uniqueExpressions = this.findUniqueExpressions(dialogues, otherDialogues);
        const personalityMarkers = this.calculatePersonalityMarkers(dialogues);
        const fingerprint = this.buildFingerprintString(sentencePattern, personalityMarkers, toneWords);

        return {
            characterName: name,
            dialogueCount,
            avgDialogueLength,
            vocabularyRichness: this.round4(vocabularyRichness),
            toneWords: toneWords.slice(0, 10),
            sentencePattern,
            uniqueExpressions: uniqueExpressions.slice(0, 5),
            personalityMarkers,
            fingerprint
        };
    }

    private calculateTTR(dialogues: string[]): number {
        if (dialogues.length === 0) return 0;
        const tokens: string[] = [];
        for (const d of dialogues) {
            for (let i = 0; i < d.length - 1; i++) {
                if (isChineseChar(d[i]) && isChineseChar(d[i + 1])) {
                    tokens.push(d.substring(i, i + 2));
                }
            }
        }
        if (tokens.length === 0) return 0;
        const unique = new Set(tokens).size;
        return unique / tokens.length;
    }

    private detectToneWords(dialogues: string[]): string[] {
        const counts = new Map<string, number>();
        for (const d of dialogues) {
            for (const word of this.toneWordSet) {
                let idx = 0;
                let count = 0;
                while ((idx = d.indexOf(word, idx)) !== -1) {
                    count++;
                    idx += word.length;
                }
                if (count > 0) {
                    counts.set(word, (counts.get(word) || 0) + count);
                }
            }
        }
        return Array.from(counts.entries())
            .sort((a, b) => b[1] - a[1])
            .map(([w]) => w);
    }

    private analyzeSentencePattern(dialogues: string[]): { short: number; medium: number; long: number } {
        if (dialogues.length === 0) return { short: 0, medium: 0, long: 0 };
        const sentences: string[] = [];
        for (const d of dialogues) {
            const parts = d.split(/[。！？!?；;]/).map(s => s.trim()).filter(s => s.length > 0);
            sentences.push(...parts);
        }
        if (sentences.length === 0) return { short: 0, medium: 0, long: 0 };
        let short = 0, medium = 0, long = 0;
        for (const s of sentences) {
            if (s.length < 10) short++;
            else if (s.length <= 30) medium++;
            else long++;
        }
        const total = sentences.length;
        return {
            short: this.round4(short / total),
            medium: this.round4(medium / total),
            long: this.round4(long / total)
        };
    }

    private findUniqueExpressions(dialogues: string[], otherDialogues: string[]): string[] {
        if (dialogues.length === 0) return [];
        const otherText = otherDialogues.join('');
        const candidateCounts = new Map<string, number>();
        for (const d of dialogues) {
            for (let n = 2; n <= 4; n++) {
                for (let i = 0; i <= d.length - n; i++) {
                    const gram = d.substring(i, i + n);
                    let allChinese = true;
                    for (const ch of gram) {
                        if (!isChineseChar(ch)) {
                            allChinese = false;
                            break;
                        }
                    }
                    if (!allChinese) continue;
                    if (this.toneWordSet.has(gram)) continue;
                    if (COMMON_WORDS.has(gram)) continue;
                    candidateCounts.set(gram, (candidateCounts.get(gram) || 0) + 1);
                }
            }
        }

        const candidates = Array.from(candidateCounts.entries())
            .filter(([gram, count]) => count >= 2 && !otherText.includes(gram))
            .sort((a, b) => b[1] - a[1])
            .map(([gram]) => gram);

        const result: string[] = [];
        const seen = new Set<string>();
        for (const gram of candidates) {
            let isSub = false;
            for (const seenGram of seen) {
                if (seenGram.includes(gram) || gram.includes(seenGram)) {
                    isSub = true;
                    break;
                }
            }
            if (!isSub) {
                result.push(gram);
                seen.add(gram);
            }
            if (result.length >= 5) break;
        }
        return result;
    }

    private calculatePersonalityMarkers(dialogues: string[]): { formality: number; emotionality: number; directness: number } {
        if (dialogues.length === 0) {
            return { formality: 0, emotionality: 0, directness: 0 };
        }
        const allText = dialogues.join('');
        const totalChars = allText.length;

        let colloquialCount = 0;
        for (const word of this.colloquialWordSet) {
            let idx = 0;
            while ((idx = allText.indexOf(word, idx)) !== -1) {
                colloquialCount++;
                idx += word.length;
            }
        }
        let formalCount = 0;
        for (const word of this.formalMarkerSet) {
            let idx = 0;
            while ((idx = allText.indexOf(word, idx)) !== -1) {
                formalCount++;
                idx += word.length;
            }
        }

        let emotionCount = 0;
        for (const word of this.emotionWordSet) {
            let idx = 0;
            while ((idx = allText.indexOf(word, idx)) !== -1) {
                emotionCount++;
                idx += word.length;
            }
        }

        let toneCount = 0;
        for (const word of this.toneWordSet) {
            let idx = 0;
            while ((idx = allText.indexOf(word, idx)) !== -1) {
                toneCount++;
                idx += word.length;
            }
        }

        const totalMarkers = colloquialCount + formalCount;
        const formality = totalMarkers > 0
            ? this.clamp01(formalCount / totalMarkers)
            : 0.5;

        const emotionality = totalChars > 0
            ? this.clamp01(emotionCount / (totalChars / 10))
            : 0;

        const toneDensity = totalChars > 0 ? toneCount / totalChars : 0;
        const sentencePattern = this.analyzeSentencePattern(dialogues);
        const directness = this.clamp01(sentencePattern.short * 0.5 + (1 - Math.min(toneDensity * 10, 1)) * 0.5);

        return {
            formality: this.round4(formality),
            emotionality: this.round4(emotionality),
            directness: this.round4(directness)
        };
    }

    private buildFingerprintString(
        pattern: { short: number; medium: number; long: number },
        markers: { formality: number; emotionality: number; directness: number },
        toneWords: string[]
    ): string {
        const lengthTag = pattern.short >= 0.5 ? '简短' : (pattern.long >= 0.4 ? '冗长' : '适中');
        const formalityTag = markers.formality > 0.6 ? '正式' : (markers.formality < 0.3 ? '口语' : '中性');
        const emotionTag = markers.emotionality > 0.3 ? '情绪化' : (markers.emotionality < 0.1 ? '冷静' : '理性');
        const directTag = markers.directness > 0.6 ? '直率' : (markers.directness < 0.4 ? '委婉' : '折中');
        const toneTag = toneWords.length > 0 ? `语气词多(${toneWords.slice(0, 2).join('/')})` : '语气词少';
        return `${directTag}-${lengthTag}-${emotionTag}-${formalityTag}-${toneTag}`;
    }

    private calculateVoiceDistinctness(fingerprints: VoiceFingerprint[]): number {
        if (fingerprints.length < 2) return 0;
        const vectors = fingerprints.map(f => this.fingerprintToVector(f));
        let totalDistance = 0;
        let pairCount = 0;
        for (let i = 0; i < vectors.length; i++) {
            for (let j = i + 1; j < vectors.length; j++) {
                totalDistance += this.cosineDistance(vectors[i], vectors[j]);
                pairCount++;
            }
        }
        return pairCount > 0 ? (totalDistance / pairCount) * 100 : 0;
    }

    private fingerprintToVector(f: VoiceFingerprint): number[] {
        return [
            f.avgDialogueLength / 100,
            f.vocabularyRichness,
            f.sentencePattern.short,
            f.sentencePattern.medium,
            f.sentencePattern.long,
            f.personalityMarkers.formality,
            f.personalityMarkers.emotionality,
            f.personalityMarkers.directness,
            Math.min(f.toneWords.length / 10, 1)
        ];
    }

    private cosineDistance(a: number[], b: number[]): number {
        if (a.length !== b.length || a.length === 0) return 1;
        let dot = 0;
        let normA = 0;
        let normB = 0;
        for (let i = 0; i < a.length; i++) {
            dot += a[i] * b[i];
            normA += a[i] * a[i];
            normB += b[i] * b[i];
        }
        const denom = Math.sqrt(normA) * Math.sqrt(normB);
        if (denom === 0) return 1;
        const similarity = dot / denom;
        return 1 - similarity;
    }

    private buildVoiceDescription(fingerprints: VoiceFingerprint[], distinctness: number): string {
        if (fingerprints.length === 0) return '无角色声音数据';
        const withDialogue = fingerprints.filter(f => f.dialogueCount > 0);
        if (withDialogue.length === 0) return '未检测到角色对话';
        const topFingerprint = withDialogue[0];
        return `共分析 ${withDialogue.length} 个有对话的角色，区分度 ${distinctness.toFixed(1)}/100，代表声音：${topFingerprint.characterName}（${topFingerprint.fingerprint}）`;
    }

    private calculateStats(characters: Character[]): {
        totalCharacters: number;
        mainCharacterCount: number;
        avgAppearancePerCharacter: number;
    } {
        const totalCharacters = characters.length;
        const mainCharacterCount = characters.filter(c => c.role === 'protagonist').length;
        const totalAppearances = characters.reduce((sum, c) => sum + c.appearanceCount, 0);
        const avgAppearancePerCharacter = totalCharacters > 0
            ? this.round2(totalAppearances / totalCharacters)
            : 0;

        return {
            totalCharacters,
            mainCharacterCount,
            avgAppearancePerCharacter
        };
    }

    private buildFrontmatter(result: CharacterAnalysisResult): string {
        const data = {
            characters: result.characters.map(c => ({
                id: c.id,
                name: c.name,
                aliases: c.aliases,
                role: c.role,
                gender: c.gender,
                firstAppearance: c.firstAppearance,
                lastAppearance: c.lastAppearance,
                appearanceCount: c.appearanceCount,
                mentionCount: c.mentionCount,
                personality: c.personality,
                abilities: c.abilities,
                characterArc: c.characterArc,
                importance: c.importance,
                timeline: c.timeline,
                dialogueCount: c.dialogueCount,
                perspectiveCount: c.perspectiveCount,
                keyEventCount: c.keyEventCount
            })),
            mainCharacter: result.mainCharacter ? {
                id: result.mainCharacter.id,
                name: result.mainCharacter.name
            } : undefined,
            relations: result.relations.map(r => ({
                fromId: r.fromId,
                toId: r.toId,
                type: r.type,
                weight: r.weight
            })),
            relationDetails: result.relationDetails,
            networkStats: result.networkStats,
            networkCentrality: result.networkCentrality,
            voiceFingerprint: result.voiceFingerprint,
            stats: result.stats
        };
        return JSON.stringify(data, null, 2);
    }

    private buildMarkdownBody(result: CharacterAnalysisResult, bookName: string): string {
        const lines: string[] = [];

        lines.push(`# ${bookName} - 人设提取报告`);
        lines.push('');

        lines.push('## 人物统计');
        lines.push('');
        lines.push(`- 总人物数：**${result.stats.totalCharacters}**`);
        lines.push(`- 主角数量：**${result.stats.mainCharacterCount}**`);
        lines.push(`- 人均出场次数：**${result.stats.avgAppearancePerCharacter}**`);
        if (result.networkStats) {
            lines.push(`- 关系网密度：**${result.networkStats.networkDensity}%**`);
            lines.push(`- 主角中心度：**${result.networkStats.protagonistCentrality}%**`);
            lines.push(`- 平均关系数：**${result.networkStats.averageDegree}**`);
            if (result.networkStats.hubCharacters.length > 0) {
                lines.push(`- 关键枢纽：**${result.networkStats.hubCharacters.join('、')}**`);
            }
        }
        lines.push('');

        lines.push('## 角色重要度排行');
        lines.push('');
        if (result.characters.length === 0) {
            lines.push('暂未检测到人物');
        } else {
            const sortedByImportance = [...result.characters]
                .sort((a, b) => (b.importance?.totalScore ?? 0) - (a.importance?.totalScore ?? 0));
            lines.push('| 排名 | 姓名 | 分级 | 综合得分 | 出场占比 | 对话占比 | 剧情推动 | 关系中心 | 视角占比 |');
            lines.push('|------|------|------|----------|----------|----------|----------|----------|----------|');
            sortedByImportance.slice(0, 10).forEach((c, idx) => {
                lines.push(`| ${idx + 1} | ${c.name} | ${this.tierLabel(c.importance?.tier)} | ${c.importance?.totalScore ?? 0} | ${c.importance?.appearanceFrequency ?? 0}% | ${c.importance?.dialogueRatio ?? 0}% | ${c.importance?.plotDrivingScore ?? 0}% | ${c.importance?.relationshipCentrality ?? 0}% | ${c.importance?.perspectiveRatio ?? 0}% |`);
            });
        }
        lines.push('');

        lines.push('## 主要人物');
        lines.push('');
        if (result.characters.length === 0) {
            lines.push('暂未检测到人物');
        } else {
            const mainChars = result.characters.filter(c =>
                c.role === 'protagonist' || c.role === 'deuteragonist' || c.importance?.tier === 'core_supporting'
            );
            for (const char of mainChars) {
                lines.push(`### ${char.name}`);
                lines.push('');
                lines.push(`- **角色定位**：${this.roleLabel(char.role)}`);
                lines.push(`- **角色分级**：${this.tierLabel(char.importance?.tier)}`);
                lines.push(`- **综合重要度**：${char.importance?.totalScore ?? 0}分`);
                lines.push(`- **性别**：${this.genderLabel(char.gender)}`);
                if (char.aliases.length > 0) {
                    // AR77 缺陷 258：渲染层再挡一道——含标点/非汉字的别名一律不输出。
                    // 数据层已修（isPlausibleName 要求全汉字），但历史缓存里可能残留，
                    // 而别名是给写作用户看的，混入对白片段会直接误导。
                    const cleanAliases = char.aliases.filter(a =>
                        a && a !== char.name && [...a].every(ch => isChineseChar(ch)),
                    );
                    if (cleanAliases.length > 0) {
                        lines.push(`- **别名**：${cleanAliases.join('、')}`);
                    }
                }
                lines.push(`- **首次出场**：${(char.firstAppearance * 100).toFixed(1)}%`);
                lines.push(`- **最后出场**：${(char.lastAppearance * 100).toFixed(1)}%`);
                lines.push(`- **出场次数**：${char.appearanceCount}`);
                lines.push(`- **提及次数**：${char.mentionCount}`);
                lines.push(`- **对话次数**：${char.dialogueCount ?? 0}`);
                lines.push(`- **视角次数**：${char.perspectiveCount ?? 0}`);
                if (char.appearance) {
                    lines.push(`- **外貌**：${char.appearance}`);
                }
                if (char.personality.length > 0) {
                    lines.push(`- **性格**：${char.personality.join('、')}`);
                }
                if (char.abilities.length > 0) {
                    lines.push(`- **能力**：${char.abilities.join('、')}`);
                }
                if (char.background) {
                    lines.push(`- **背景**：${char.background}`);
                }

                if (char.characterArc) {
                    lines.push(`- **角色弧光**：`);
                    lines.push(`  - 转变类型：${this.transformationLabel(char.characterArc.transformationType)}`);
                    lines.push(`  - 弧光完整度：${char.characterArc.completeness}分`);
                    if (char.characterArc.initialState.goals.length > 0) {
                        lines.push(`  - 初始目标：${char.characterArc.initialState.goals[0]}`);
                    }
                }

                if (char.growthStages.length > 0) {
                    lines.push(`- **成长阶段**：`);
                    for (const stage of char.growthStages.slice(0, 5)) {
                        lines.push(`  - ${(stage.position * 100).toFixed(1)}%：${stage.description}`);
                    }
                }

                if (char.characterArc?.growthNodes && char.characterArc.growthNodes.length > 0) {
                    lines.push(`- **成长节点**：`);
                    for (const node of char.characterArc.growthNodes.slice(0, 5)) {
                        const trigger = node.trigger ? `（触发：${node.trigger}）` : '';
                        lines.push(`  - ${(node.position * 100).toFixed(1)}% [${node.changeType}]${trigger}：${node.event.length > 50 ? node.event.substring(0, 50) + '...' : node.event}`);
                    }
                }

                if (char.relationships.length > 0) {
                    lines.push(`- **人物关系**：`);
                    for (const rel of char.relationships.slice(0, 5)) {
                        lines.push(`  - ${rel.targetName}（${rel.type}）`);
                    }
                }

                if (char.timeline && char.timeline.length > 0) {
                    lines.push(`- **成长时间线**：`);
                    for (const event of char.timeline.slice(0, 8)) {
                        const icon = this.timelineEventIcon(event.type);
                        lines.push(`  - ${(event.position * 100).toFixed(1)}% ${icon} ${event.title}`);
                    }
                }
                lines.push('');
            }
        }

        lines.push('## 全部人物列表');
        lines.push('');
        if (result.characters.length === 0) {
            lines.push('暂未检测到人物');
        } else {
            lines.push('| 姓名 | 定位 | 分级 | 出场次数 | 提及次数 | 首次出场 | 最后出场 |');
            lines.push('|------|------|------|----------|----------|----------|----------|');
            for (const c of result.characters) {
                lines.push(`| ${c.name} | ${this.roleLabel(c.role)} | ${this.tierLabel(c.importance?.tier)} | ${c.appearanceCount} | ${c.mentionCount} | ${(c.firstAppearance * 100).toFixed(1)}% | ${(c.lastAppearance * 100).toFixed(1)}% |`);
            }
        }
        lines.push('');

        lines.push('## 人物关系网络');
        lines.push('');
        // AR77 缺陷 267：渲染前先剔除孤儿边。
        //
        // 真实数据（2026-12-14 全本报告）：2296 条关系里 **1035 条两端找不到角色**，
        // 渲染成 `| 金剑 | - | 互动 | 100% |` —— 直接把脏数据摆给用户看。
        //
        // 孤儿边的成因在数据层（缺陷 261/266 已修），但渲染层必须自己兜底：
        // 关系表与角色表是两套数据，任何一边不同步都不该让报告出现 `-`。
        const charById = new Map(result.characters.map(c => [c.id, c]));
        const liveRelations = result.relations.filter(
            r => charById.has(r.fromId) && charById.has(r.toId),
        );
        if (liveRelations.length < result.relations.length) {
            log.debug(
                `[CharacterDeconstructor] 渲染时剔除 ${result.relations.length - liveRelations.length} 条孤儿关系边`
                + `（保留 ${liveRelations.length} 条）`,
            );
        }
        if (liveRelations.length === 0) {
            lines.push('暂未检测到明显人物关系');
        } else {
            lines.push('| 人物A | 人物B | 关系类型 | 关系强度 |');
            lines.push('|-------|-------|----------|----------|');
            for (const r of liveRelations) {
                const fromChar = charById.get(r.fromId)!;
                const toChar = charById.get(r.toId)!;
                lines.push(`| ${fromChar.name} | ${toChar.name} | ${r.type} | ${(r.weight * 100).toFixed(0)}% |`);
            }
        }
        lines.push('');

        if (result.relationDetails && result.relationDetails.length > 0) {
            lines.push('## 关系深度分析');
            lines.push('');
            for (const rd of result.relationDetails.slice(0, 10)) {
                const fromChar = result.characters.find(c => c.id === rd.fromId);
                const toChar = result.characters.find(c => c.id === rd.toId);
                lines.push(`### ${fromChar?.name || rd.fromId} ↔ ${toChar?.name || rd.toId}`);
                lines.push('');
                lines.push(`- **关系类型**：${rd.type}`);
                lines.push(`- **关系强度**：${rd.strength}%`);
                if (rd.history && rd.history.length > 0) {
                    lines.push(`- **关系变化**：`);
                    for (const h of rd.history) {
                        lines.push(`  - ${(h.position * 100).toFixed(1)}%：${h.fromType} → ${h.toType}`);
                    }
                }
                if (rd.keyEvents && rd.keyEvents.length > 0) {
                    lines.push(`- **关键事件**：`);
                    for (const e of rd.keyEvents) {
                        lines.push(`  - ${e.length > 60 ? e.substring(0, 60) + '...' : e}`);
                    }
                }
                lines.push('');
            }
        }

        if (result.networkCentrality) {
            lines.push('## 角色网络分析');
            lines.push('');
            const nc = result.networkCentrality;
            lines.push(`- **网络密度**：${(nc.networkDensity * 100).toFixed(1)}%`);
            lines.push(`- **平均路径长度**：${nc.avgPathLength}`);
            lines.push(`- **社区数量**：${nc.communities.length}`);
            lines.push(`- **概览**：${nc.description}`);
            lines.push('');
            if (nc.centrality.length > 0) {
                lines.push('### 中心性排名');
                lines.push('');
                lines.push('| 角色 | 角色定位 | 度中心性 | 接近中心性 | 介数中心性 | PageRank |');
                lines.push('|------|----------|----------|------------|------------|----------|');
                const sortedByPR = [...nc.centrality].sort((a, b) => b.pagerank - a.pagerank);
                for (const c of sortedByPR) {
                    lines.push(`| ${c.characterName} | ${this.networkRoleLabel(c.role)} | ${(c.degreeCentrality * 100).toFixed(1)}% | ${(c.closenessCentrality * 100).toFixed(1)}% | ${(c.betweennessCentrality * 100).toFixed(1)}% | ${c.pagerank.toFixed(4)} |`);
                }
                lines.push('');
            }
            if (nc.communities.length > 0) {
                lines.push('### 社区划分');
                lines.push('');
                for (const comm of nc.communities) {
                    lines.push(`- **社区 ${comm.id + 1}**（${comm.members.length}人）：${comm.members.join('、')}`);
                }
                lines.push('');
            }
            if (nc.edges.length > 0) {
                lines.push('### 共现边（权重 Top 10）');
                lines.push('');
                lines.push('| 角色 A | 角色 B | 共现次数 |');
                lines.push('|--------|--------|----------|');
                const sortedEdges = [...nc.edges].sort((a, b) => b.weight - a.weight).slice(0, 10);
                for (const e of sortedEdges) {
                    lines.push(`| ${e.source} | ${e.target} | ${e.weight} |`);
                }
                lines.push('');
            }
        }

        if (result.voiceFingerprint) {
            lines.push('## 角色声音指纹');
            lines.push('');
            const vf = result.voiceFingerprint;
            lines.push(`- **区分度**：${vf.distinctness}/100`);
            lines.push(`- **概览**：${vf.description}`);
            lines.push('');
            const withDialogue = vf.characters.filter(f => f.dialogueCount > 0);
            if (withDialogue.length === 0) {
                lines.push('暂未检测到角色对话');
                lines.push('');
            } else {
                for (const f of withDialogue) {
                    lines.push(`### ${f.characterName}`);
                    lines.push('');
                    lines.push(`- **指纹**：\`${f.fingerprint}\``);
                    lines.push(`- **对话次数**：${f.dialogueCount}`);
                    lines.push(`- **平均对话长度**：${f.avgDialogueLength} 字`);
                    lines.push(`- **词汇丰富度（TTR）**：${(f.vocabularyRichness * 100).toFixed(1)}%`);
                    if (f.toneWords.length > 0) {
                        lines.push(`- **语气词**：${f.toneWords.join('、')}`);
                    }
                    lines.push(`- **句式分布**：短句 ${(f.sentencePattern.short * 100).toFixed(0)}% / 中句 ${(f.sentencePattern.medium * 100).toFixed(0)}% / 长句 ${(f.sentencePattern.long * 100).toFixed(0)}%`);
                    lines.push(`- **性格标记**：正式度 ${(f.personalityMarkers.formality * 100).toFixed(0)}% / 情感度 ${(f.personalityMarkers.emotionality * 100).toFixed(0)}% / 直接度 ${(f.personalityMarkers.directness * 100).toFixed(0)}%`);
                    if (f.uniqueExpressions.length > 0) {
                        lines.push(`- **独特表达**：${f.uniqueExpressions.join('、')}`);
                    }
                    lines.push('');
                }
            }
        }

        return lines.join('\n');
    }

    private networkRoleLabel(role: 'protagonist' | 'major' | 'supporting' | 'minor'): string {
        const labels: Record<string, string> = {
            protagonist: '主角',
            major: '主要',
            supporting: '配角',
            minor: '边缘'
        };
        return labels[role] || role;
    }

    private tierLabel(tier?: CharacterImportance['tier']): string {
        const labels: Record<string, string> = {
            protagonist: '主角',
            core_supporting: '核心配角',
            important_supporting: '重要配角',
            minor_supporting: '次要配角',
            extra: '路人角色'
        };
        return labels[tier || 'extra'] || '未知';
    }

    private transformationLabel(type: CharacterArc['transformationType']): string {
        const labels: Record<CharacterArc['transformationType'], string> = {
            growth: '成长型',
            fall: '堕落型',
            awakening: '觉醒型',
            darkening: '黑化型',
            return: '回归型',
            stable: '稳定型'
        };
        return labels[type] || type;
    }

    private timelineEventIcon(type: CharacterTimelineEvent['type']): string {
        const icons: Record<CharacterTimelineEvent['type'], string> = {
            appearance: '👤',
            growth: '📈',
            relationship: '💞',
            plot: '📌',
            turning_point: '⚡'
        };
        return icons[type] || '•';
    }

    private roleLabel(role: Character['role']): string {
        const labels: Record<Character['role'], string> = {
            protagonist: '主角',
            deuteragonist: '主要配角',
            antagonist: '反派',
            supporting: '配角',
            minor: '小角色'
        };
        return labels[role] || role;
    }

    private genderLabel(gender?: 'male' | 'female' | 'unknown'): string {
        const labels: Record<string, string> = {
            male: '男',
            female: '女',
            unknown: '未知'
        };
        return labels[gender || 'unknown'] || '未知';
    }

    private clamp01(v: number): number {
        return Math.max(0, Math.min(1, v));
    }

    private round2(n: number): number {
        return Math.round(n * 100) / 100;
    }

    private async enhanceCharacterRelations(
        text: string,
        result: CharacterAnalysisResult
    ): Promise<CharacterAnalysisResult> {
        if (!this.vectorEnhancer || result.relations.length === 0) return result;

        const RELATION_TYPE_REFERENCES: { type: string; description: string }[] = [
            { type: '父亲', description: '父子关系 父女关系 父亲和孩子' },
            { type: '母亲', description: '母子关系 母女关系 母亲和孩子' },
            { type: '师父', description: '师徒关系 师父和徒弟 传授技艺' },
            { type: '徒弟', description: '徒弟和师父 学习技艺的人' },
            { type: '师兄', description: '同门师兄弟 师姐师妹 同门关系' },
            { type: '朋友', description: '朋友关系 好友 知己 志同道合' },
            { type: '敌人', description: '敌对关系 仇人 对手 互相敌视' },
            { type: '恋人', description: '恋人关系 情侣 爱人 喜欢的人' },
            { type: '亲人', description: '亲属关系 家人 亲戚 血缘关系' },
            { type: '君臣', description: '君臣关系 君主和臣子 上下级' },
            { type: '兄弟', description: '兄弟关系 兄弟情深 结拜兄弟' },
            { type: '姐妹', description: '姐妹关系 姐妹情深 结拜姐妹' },
            { type: '夫妻', description: '夫妻关系 丈夫和妻子 配偶' },
            { type: '对手', description: '竞争关系 竞争对手 棋逢对手' },
            { type: '恩人', description: '施恩与报恩 救命恩人 提携之恩' },
            { type: '仇人', description: '仇恨关系 不共戴天 血海深仇' }
        ];

        const relationContexts: string[] = [];
        const relationIndices: number[] = [];

        for (let i = 0; i < result.relations.length; i++) {
            const rel = result.relations[i];
            const charA = result.characters.find(c => c.id === rel.fromId);
            const charB = result.characters.find(c => c.id === rel.toId);
            if (!charA || !charB) continue;

            const contextWindow = 200;
            let contextFound = '';
            let idx = 0;
            while ((idx = text.indexOf(charA.name, idx)) !== -1) {
                const start = Math.max(0, idx - contextWindow);
                const end = Math.min(text.length, idx + charA.name.length + contextWindow);
                const context = text.substring(start, end);
                if (context.includes(charB.name)) {
                    contextFound = context;
                    break;
                }
                idx += charA.name.length;
            }

            if (contextFound) {
                relationContexts.push(contextFound);
                relationIndices.push(i);
            }
        }

        if (relationContexts.length === 0) return result;

        const refTexts = RELATION_TYPE_REFERENCES.map(r => r.description);
        const allTexts = [...refTexts, ...relationContexts];
        const allVectors = await this.vectorEnhancer.embedTexts(allTexts);

        const refVectors = allVectors.slice(0, refTexts.length);
        const contextVectors = allVectors.slice(refTexts.length);

        const newRelations = [...result.relations];
        const newCharacters = result.characters.map(c => ({ ...c, relationships: [...c.relationships] }));

        for (let i = 0; i < relationContexts.length; i++) {
            const globalIdx = relationIndices[i];
            const contextVec = contextVectors[i];

            let bestType = newRelations[globalIdx].type;
            let bestScore = 0;

            for (let j = 0; j < RELATION_TYPE_REFERENCES.length; j++) {
                const score = this.vectorEnhancer.cosineSimilarity(contextVec, refVectors[j]);
                if (score > bestScore && score > this.vectorThreshold) {
                    bestScore = score;
                    bestType = RELATION_TYPE_REFERENCES[j].type;
                }
            }

            if (bestScore > this.vectorThreshold && bestType !== newRelations[globalIdx].type) {
                newRelations[globalIdx].type = bestType;
                newRelations[globalIdx].weight = this.clamp01(newRelations[globalIdx].weight + bestScore * 0.2);

                const fromChar = newCharacters.find(c => c.id === newRelations[globalIdx].fromId);
                const toChar = newCharacters.find(c => c.id === newRelations[globalIdx].toId);

                if (fromChar) {
                    const relIdx = fromChar.relationships.findIndex(r => r.targetId === newRelations[globalIdx].toId);
                    if (relIdx !== -1) {
                        fromChar.relationships[relIdx].type = bestType;
                    }
                }
                if (toChar) {
                    const relIdx = toChar.relationships.findIndex(r => r.targetId === newRelations[globalIdx].fromId);
                    if (relIdx !== -1) {
                        toChar.relationships[relIdx].type = bestType;
                    }
                }
            }
        }

        return {
            ...result,
            characters: newCharacters,
            relations: newRelations
        };
    }

    private buildPersonalityTagDescriptions(tags: string[]): Array<{ tag: string; description: string }> {
        return tags.map(tag => ({
            tag,
            description: `${tag} 性格特点 人物性格 ${tag}的人`
        }));
    }

    private buildAbilityTypeDescriptions(types: string[]): Array<{ type: string; description: string }> {
        return types.map(type => ({
            type,
            description: `${type} 能力类型 修炼 ${type}能力 精通${type}`
        }));
    }

    private async enhanceCharacterFeatures(
        text: string,
        result: CharacterAnalysisResult
    ): Promise<CharacterAnalysisResult> {
        if (!this.vectorEnhancer) return result;

        const personalityTags = this.genreConfig.personalityTags;
        const abilityTypes = this.genreConfig.abilityTypes;
        const backgroundTypes = this.genreConfig.backgroundTypes;

        const PERSONALITY_TRAITS = this.buildPersonalityTagDescriptions(personalityTags);
        const ABILITY_CATEGORIES = this.buildAbilityTypeDescriptions(abilityTypes);
        const BACKGROUND_TYPES = backgroundTypes.map(bg => ({
            type: bg,
            description: `${bg} 背景出身 来自${bg} ${bg}出身`
        }));

        const newCharacters = result.characters.map(char => ({ ...char }));

        const personalityRefTexts = PERSONALITY_TRAITS.map(p => p.description);
        const abilityRefTexts = ABILITY_CATEGORIES.map(a => a.description);
        const backgroundRefTexts = BACKGROUND_TYPES.map(b => b.description);

        const [personalityVectors, abilityVectors, backgroundVectors] = await Promise.all([
            this.vectorEnhancer.embedTexts(personalityRefTexts),
            this.vectorEnhancer.embedTexts(abilityRefTexts),
            this.vectorEnhancer.embedTexts(backgroundRefTexts)
        ]);
        await yieldToUI();

        // 先收集所有角色的上下文文本，再批量向量化
        const charContexts: Array<{ char: typeof newCharacters[0]; allContextText: string }> = [];
        for (const char of newCharacters) {
            const contextWindow = 150;
            const contexts: string[] = [];
            let idx = 0;
            while ((idx = text.indexOf(char.name, idx)) !== -1 && contexts.length < 10) {
                const start = Math.max(0, idx - contextWindow);
                const end = Math.min(text.length, idx + char.name.length + contextWindow);
                contexts.push(text.substring(start, end));
                idx += char.name.length;
            }

            if (contexts.length === 0) continue;
            charContexts.push({ char, allContextText: contexts.join(' ') });
        }

        if (charContexts.length === 0) {
            return { ...result, characters: newCharacters };
        }

        // 批量向量化所有角色上下文
        const contextVectors = await this.vectorEnhancer.embedTexts(
            charContexts.map(c => c.allContextText)
        );

        for (let ci = 0; ci < charContexts.length; ci++) {
            const char = charContexts[ci].char;
            const contextVector = contextVectors[ci];

            const personalityScores: Array<{ tag: string; score: number }> = [];
            for (let i = 0; i < PERSONALITY_TRAITS.length; i++) {
                const score = this.vectorEnhancer.cosineSimilarity(contextVector, personalityVectors[i]);
                if (score > this.vectorThreshold) {
                    personalityScores.push({ tag: PERSONALITY_TRAITS[i].tag, score });
                }
            }
            personalityScores.sort((a, b) => b.score - a.score);
            const topPersonality = personalityScores.slice(0, 8).map(p => p.tag);

            const mergedPersonality = [...new Set([...char.personality.filter(t => personalityTags.includes(t)), ...topPersonality])];
            char.personality = mergedPersonality.slice(0, 8);

            const abilityScores: Array<{ type: string; score: number }> = [];
            for (let i = 0; i < ABILITY_CATEGORIES.length; i++) {
                const score = this.vectorEnhancer.cosineSimilarity(contextVector, abilityVectors[i]);
                if (score > this.vectorThreshold) {
                    abilityScores.push({ type: ABILITY_CATEGORIES[i].type, score });
                }
            }
            abilityScores.sort((a, b) => b.score - a.score);
            const topAbilities = abilityScores.slice(0, 8).map(a => a.type);

            const mergedAbilities = [...new Set([...char.abilities.filter(a => abilityTypes.includes(a)), ...topAbilities])];
            char.abilities = mergedAbilities.slice(0, 8);

            if (!char.background) {
                let bestType = '';
                let bestScore = 0;

                for (let i = 0; i < BACKGROUND_TYPES.length; i++) {
                    const score = this.vectorEnhancer.cosineSimilarity(contextVector, backgroundVectors[i]);
                    if (score > bestScore && score > this.vectorThreshold) {
                        bestScore = score;
                        bestType = BACKGROUND_TYPES[i].type;
                    }
                }

                if (bestType) {
                    char.background = `${bestType}（语义识别）`;
                }
            }
        }

        return {
            ...result,
            characters: newCharacters
        };
    }

    private async enhanceGrowthStages(
        text: string,
        result: CharacterAnalysisResult
    ): Promise<CharacterAnalysisResult> {
        if (!this.vectorEnhancer) return result;

        const GROWTH_STAGE_REFERENCES: { stage: string; description: string }[] = [
            { stage: '初出茅庐', description: '刚刚出道 初入江湖 稚嫩青涩 经验不足' },
            { stage: '崭露头角', description: '小试牛刀 初露锋芒 开始出名 小有名气' },
            { stage: '成长历练', description: '历经磨难 不断成长 积累经验 逐步变强' },
            { stage: '实力大增', description: '实力暴涨 修为大进 突破瓶颈 实力飞跃' },
            { stage: '独当一面', description: '独挑大梁 独当一面 能够自立 独步天下' },
            { stage: '巅峰对决', description: '巅峰之战 最强对决 生死较量 终极一战' },
            { stage: '功成名就', description: '功成名就 名满天下 成就伟业 达到巅峰' }
        ];

        const newCharacters = result.characters.map(char => ({
            ...char,
            growthStages: char.growthStages.map(s => ({ ...s }))
        }));

        for (const char of newCharacters) {
            if (char.growthStages.length === 0) continue;

            const stageExcerpts = char.growthStages.map(s => s.description);
            const refTexts = GROWTH_STAGE_REFERENCES.map(g => g.description);
            const allTexts = [...refTexts, ...stageExcerpts];
            const allVectors = await this.vectorEnhancer.embedTexts(allTexts);

            const refVectors = allVectors.slice(0, refTexts.length);
            const stageVectors = allVectors.slice(refTexts.length);

            for (let i = 0; i < char.growthStages.length; i++) {
                const stageVec = stageVectors[i];
                if (!stageVec) continue;

                let bestStage = '';
                let bestScore = 0;

                for (let j = 0; j < GROWTH_STAGE_REFERENCES.length; j++) {
                    const score = this.vectorEnhancer.cosineSimilarity(stageVec, refVectors[j]);
                    if (score > bestScore && score > this.vectorThreshold) {
                        bestScore = score;
                        bestStage = GROWTH_STAGE_REFERENCES[j].stage;
                    }
                }

                if (bestStage) {
                    char.growthStages[i].description = `${bestStage}：${char.growthStages[i].description}`;
                }
            }
        }

        return {
            ...result,
            characters: newCharacters
        };
    }

    private async enhanceCharacterRoles(
        text: string,
        result: CharacterAnalysisResult
    ): Promise<CharacterAnalysisResult> {
        if (!this.vectorEnhancer || result.characters.length === 0) return result;

        const ROLE_REFERENCES: { role: Character['role']; description: string }[] = [
            { role: 'protagonist', description: '主角 主人公 故事核心 第一主角' },
            { role: 'deuteragonist', description: '主要配角 重要配角 第二主角' },
            { role: 'antagonist', description: '反派 敌人 对立面 邪恶角色 仇敌 对手' },
            { role: 'supporting', description: '配角 辅助角色 次要角色' },
            { role: 'minor', description: '小角色 龙套 出场很少' }
        ];

        const characterDescriptions: string[] = [];

        for (const char of result.characters) {
            const parts: string[] = [];
            parts.push(`姓名：${char.name}`);
            if (char.personality.length > 0) {
                parts.push(`性格：${char.personality.join('、')}`);
            }
            if (char.abilities.length > 0) {
                parts.push(`能力：${char.abilities.join('、')}`);
            }
            if (char.background) {
                parts.push(`背景：${char.background}`);
            }
            if (char.relationships.length > 0) {
                parts.push(`关系：${char.relationships.map(r => `${r.targetName}(${r.type})`).join('、')}`);
            }
            parts.push(`出场次数：${char.appearanceCount}`);
            parts.push(`提及次数：${char.mentionCount}`);
            characterDescriptions.push(parts.join('；'));
        }

        const refTexts = ROLE_REFERENCES.map(r => r.description);
        const allTexts = [...refTexts, ...characterDescriptions];
        const allVectors = await this.vectorEnhancer.embedTexts(allTexts);

        const refVectors = allVectors.slice(0, refTexts.length);
        const charVectors = allVectors.slice(refTexts.length);

        const mainChar = result.mainCharacter;
        const mainName = mainChar?.name || '';

        const newCharacters = result.characters.map((char, idx) => {
            const charVec = charVectors[idx];
            if (!charVec) return char;

            let bestRole = char.role;
            let bestScore = 0;

            for (let j = 0; j < ROLE_REFERENCES.length; j++) {
                const score = this.vectorEnhancer!.cosineSimilarity(charVec, refVectors[j]);
                if (score > bestScore) {
                    bestScore = score;
                    bestRole = ROLE_REFERENCES[j].role;
                }
            }

            // AR77 缺陷 255：向量相似度不能用来判「谁是主角」。
            //
            // 真实后果（《莽荒纪》174 个角色）：85 个被标成 protagonist（49%）。
            // 原因：`'主角 主人公 故事核心 第一主角'` 这条参考向量描述的其实是
            // **「重要人物」的通用语义**，任何戏份多的角色都和它接近；而
            // 「主角」在语义上是全篇唯一的，不是可以按相似度分配的标签。
            //
            // 修法：向量只用于区分「主要配角 / 配角 / 小角色」这类**可重数**的标签，
            // protagonist / antagonist 由下面单独的、全篇唯一的判定决定。
            if (bestRole === 'protagonist') {
                bestRole = 'deuteragonist';
            }

            if (mainName && char.name !== mainName) {
                const isAntagonist = this.hasNegativeRelationWithMain(text, char.name, mainName);
                if (isAntagonist) {
                    bestRole = 'antagonist';
                }
            }

            return { ...char, role: bestRole };
        });

        const protagonist = this.determineMainCharacter(newCharacters, text);
        if (protagonist) {
            const protIdx = newCharacters.findIndex(c => c.id === protagonist.id);
            if (protIdx !== -1) {
                // 唯一主角保证：先把其他所有 protagonist 降级，再设置这唯一一个
                for (const c of newCharacters) {
                    if (c.role === 'protagonist') c.role = 'deuteragonist';
                }
                newCharacters[protIdx] = { ...newCharacters[protIdx], role: 'protagonist' };
            }
        }

        newCharacters.sort((a, b) => {
            const roleOrder: Record<Character['role'], number> = {
                protagonist: 0,
                deuteragonist: 1,
                antagonist: 2,
                supporting: 3,
                minor: 4
            };
            const roleDiff = roleOrder[a.role] - roleOrder[b.role];
            if (roleDiff !== 0) return roleDiff;
            return b.mentionCount - a.mentionCount;
        });

        const mainCharacter = newCharacters.find(c => c.role === 'protagonist') || newCharacters[0];

        return {
            ...result,
            characters: newCharacters,
            mainCharacter
        };
    }

    /**
     * 计算质量分数。
     * @param result - 结果
      * @returns QualityScore 实例
     */
    calculateQualityScore(result: CharacterAnalysisResult): QualityScore {
        const characterCountScore = this.clamp01(result.characters.length / 10) * 100;

        let personalityQuality = 0;
        let abilityQuality = 0;
        const mainChars = result.characters.filter(c =>
            c.role === 'protagonist' || c.role === 'deuteragonist'
        );

        if (mainChars.length > 0) {
            for (const char of mainChars) {
                const personalityInGenre = char.personality.filter(t =>
                    this.genreConfig.personalityTags.includes(t)
                ).length;
                personalityQuality += this.clamp01(personalityInGenre / 5) * 100;

                const abilityInGenre = char.abilities.filter(a =>
                    this.genreConfig.abilityTypes.includes(a)
                ).length;
                abilityQuality += this.clamp01(abilityInGenre / 5) * 100;
            }
            personalityQuality /= mainChars.length;
            abilityQuality /= mainChars.length;
        }

        let mainCharacterConfidence = 0;
        if (result.mainCharacter && result.characters.length > 1) {
            const mainMentionRatio = result.mainCharacter.mentionCount /
                Math.max(result.characters[1]?.mentionCount || 1, 1);
            mainCharacterConfidence = this.clamp01(mainMentionRatio / 3) * 100;
        } else if (result.mainCharacter) {
            mainCharacterConfidence = 100;
        }

        const roleTypes = new Set(result.characters.map(c => c.role));
        const roleDistributionScore = this.clamp01(roleTypes.size / 4) * 100;

        const totalScore = Math.round(
            characterCountScore * 0.2 +
            personalityQuality * 0.25 +
            abilityQuality * 0.25 +
            mainCharacterConfidence * 0.2 +
            roleDistributionScore * 0.1
        );

        return {
            totalScore,
            characterCountScore: Math.round(characterCountScore),
            personalityQualityScore: Math.round(personalityQuality),
            abilityQualityScore: Math.round(abilityQuality),
            mainCharacterConfidence: Math.round(mainCharacterConfidence),
            roleDistributionScore: Math.round(roleDistributionScore)
        };
    }
}
