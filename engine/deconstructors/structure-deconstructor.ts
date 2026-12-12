/**
 * structure-deconstructor.ts — 结构拆解器
 *
 * 功能：基于纯统计方法分析小说结构，提供起承转合段落划分、
 *       节奏单元识别（卷/章/节）、三线结构初步分析等多维度结构信息
 * 性能：10万字取样 + async 协作式让出，避免长文本阻塞主线程
 */

import { kbBookStructureBreakdownFile } from '@/shared/paths';
import { splitParagraphsWithoutTitles } from '@/shared/text-utils';
import { countCjkWordsAndNumbers } from '@/shared/word-count';
import { VectorEnhancer } from '@/engine/vector-enhancer';
import { yieldToUI } from '@/shared/yield';
import { NARRATIVE_TEMPORALITY_WORDS, SHOW_TELL_WORDS } from '@/engine/dimension-keywords';
import type { LLMEnhancer } from '@/engine/llm-enhancer';
import { createLogger } from '@/shared/logger';
import { writeVaultText } from '@/shared/file-system-port';
import { buildGuardedReport } from '@/shared/report-size-guard';


const log = createLogger('StructureDeconstructor');
/**
 * QCCH 结构分段。
 */
export interface QCCHSegment {
    type: '起' | '承' | '转' | '合';
    startPosition: number;
    endPosition: number;
    chapterRange?: [number, number];
    description: string;
}

/**
 * 节奏单元。
 */
export interface RhythmUnit {
    level: 'volume' | 'chapter' | 'section';
    index: number;
    title: string;
    startPosition: number;
    endPosition: number;
    wordCount: number;
}

/**
 * 三线结构。
 */
export interface ThreeLineStructure {
    mainLine: {
        description: string;
        keyNodes: Array<{ position: number; description: string }>;
    };
    subLine: {
        description: string;
        keyNodes: Array<{ position: number; description: string }>;
    };
    romanceLine: {
        description: string;
        keyNodes: Array<{ position: number; description: string }>;
    };
}

/**
 * 叙事顺序。
 */
export type NarrativeOrder = 'chronological' | 'analeptic' | 'proleptic' | 'mixed';
/**
 * 叙事时距。
 */
export type NarrativeDuration = 'scene' | 'summary' | 'pause' | 'ellipsis' | 'stretch';
/**
 * 叙事频率。
 */
export type NarrativeFrequency = 'singulative' | 'repeating' | 'iterative';

/**
 * 叙事时间性分析结果。
 */
export interface NarrativeTemporalityResult {
    order: {
        type: NarrativeOrder;
        flashbacks: Array<{
            position: number;
            targetPosition: number;
            description: string;
        }>;
        flashforwards: Array<{
            position: number;
            targetPosition: number;
            description: string;
        }>;
        confidence: number;
    };
    duration: {
        distribution: Record<NarrativeDuration, number>;
        dominantType: NarrativeDuration;
        description: string;
    };
    frequency: {
        type: NarrativeFrequency;
        repetitiveEvents: Array<{
            description: string;
            count: number;
            position: number;
        }>;
        description: string;
    };
    description: string;
}

/**
 * 结构模板类型。
 */
export type StructureTemplateType =
    | 'three_act'
    | 'hero_journey'
    | 'kishotenketsu'
    | 'save_the_cat'
    | 'webnovel_formula'
    | 'custom';

/**
 * 结构模板匹配。
 */
export interface StructureTemplateMatch {
    template: StructureTemplateType;
    matchScore: number;
    matchedNodes: Array<{
        nodeName: string;
        position: number;
        confidence: number;
        description: string;
    }>;
    missingNodes: string[];
    description: string;
}

/**
 * 结构模板匹配结果。
 */
export interface StructureTemplateResult {
    bestMatch: StructureTemplateMatch;
    allMatches: StructureTemplateMatch[];
    description: string;
}

/**
 * 结构分析结果。
 */
export interface StructureAnalysisResult {
    qcchSegments: QCCHSegment[];
    rhythmUnits: RhythmUnit[];
    threeLineStructure: ThreeLineStructure;
    structureType: string;
    stats: {
        volumeCount: number;
        chapterCount: number;
        avgChapterWordCount: number;
        totalWordCount: number;
    };
    narrativeTemporality?: NarrativeTemporalityResult;
    templateMatch?: StructureTemplateResult;
}

/**
 * 主线关键词（AR77 缺陷 219）。
 *
 * 旧表含 `'他' '她' '自己' '我'` —— 任何叙事文本都必中，
 * 于是「纯环境描写」也能得到「主线强度 100%」。
 * 只保留**真正的剧情推进动词/名词**，代词不算主线信号。
 */
const MAIN_LINE_KEYWORDS = [
    '决定', '踏上', '突破', '挑战', '战斗', '觉醒',
    '发现真相', '得知', '领悟', '目标', '使命', '复仇', '追寻'
];

const SUB_LINE_KEYWORDS = [
    '配角', '朋友', '兄弟', '姐妹', '师父', '徒弟',
    '家族', '门派', '势力', '国家', '组织',
    '秘密', '阴谋', '计划', '任务', '使命'
];

/**
 * 感情线关键词（AR77 缺陷 219）。
 *
 * 旧表含 `'温暖' '温柔' '担心'` —— 描述天气/性格/日常也命中。
 * 只保留**明确的亲密关系信号**。
 */
const ROMANCE_KEYWORDS = [
    '喜欢', '心动', '心跳', '害羞', '脸红',
    '拥抱', '牵手', '亲吻', '吻',
    '思念', '想念', '牵挂', '吃醋', '嫉妒',
    '告白', '表白', '在一起', '分手', '重逢'
];

const MAIN_LINE_REFERENCE = '主角成长 个人奋斗 主线剧情 核心目标 最终使命 冒险旅程 成长蜕变 战胜强敌';
const SUB_LINE_REFERENCE = '配角故事 势力斗争 家族恩怨 门派纷争 阴谋诡计 秘密揭露 团队合作 友情羁绊';
const ROMANCE_LINE_REFERENCE = '爱情发展 情感纠葛 甜蜜互动 心动瞬间 表白告白 深情陪伴 爱恨情仇';

const QCCH_REFERENCES = [
    { type: '起', text: '开篇 世界观建立 人物登场 背景交代 初始冲突 引子 序幕 开端' },
    { type: '承', text: '剧情发展 矛盾升级 人物关系推进 线索展开 铺垫蓄势 循序渐进' },
    { type: '转', text: '高潮转折 剧情反转 冲突爆发 危机降临 命运转折 重大变故' },
    { type: '合', text: '结局收尾 冲突解决 人物归宿 真相大白 余韵悠长 圆满落幕' }
];

const STRUCTURE_TYPE_REFERENCES = [
    { type: '长篇多卷结构', text: '宏大叙事 多卷展开 复杂世界观 多条线索交织 史诗级故事' },
    { type: '中长篇结构', text: '完整故事 有明确主线 人物成长弧线完整 适度复杂' },
    { type: '中篇结构', text: '集中叙事 单一主线 紧凑情节 中等篇幅' },
    { type: '短篇分章结构', text: '分章节但篇幅较短 故事完整但精炼' },
    { type: '短篇单篇结构', text: '单一场景 单一事件 篇幅短小 精炼集中' }
];

/**
 * 时间标记必须出现在段首多少字内才算叙事跳转（AR77 缺陷 191）。
 *
 * 太宽 → 比喻/对话提及混进来（「一如往昔」）；太窄 → 漏掉「那天夜里」这类
 * 带少量修饰的写法。8 实测把《莽荒纪》前 50 万字的命中从 136 段压到 32 段。
 */
const NARRATIVE_MARKER_LEAD_WINDOW = 8;

const ANALEPTIC_MARKERS = [
    '回忆', '往昔', '从前', '曾经', '那时', '当年', '多年前', '记忆中',
    '想起', '回想', '追溯', '追忆', '追思', '追念', '追怀', '追想',
    '追述', '追记', '记忆犹新', '历历在目', '恍如昨日', '想当年',
    '曾几何时', '想当初', '遥想当年', '忆往昔', '忆当年', '前世',
    '前生', '上辈子', '往事', '当年'
];

const PROLEPTIC_MARKERS = [
    '后来', '多年后', '日后', '将来', '未来', '最终', '结局', '终将',
    '终究', '终会', '终有一天', '迟早', '总有一天', '不久的将来',
    '不远的将来', '预言', '预示', '预兆', '命中注定', '注定',
    '宿命', '天命', '往后', '今后', '此后', '从此以后', '终于',
    '结局', '结局是', '最终结局'
];

const ITERATIVE_FREQUENCY_MARKERS = [
    '每天', '每日', '天天', '每次', '每当', '常常', '经常', '总是',
    '时常', '往往', '日复一日', '年复一年', '周而复始', '循环往复',
    '时时', '每每', '一向', '一直', '一贯', '素来', '从来', '向来',
    '历来', '日日', '逐日'
];

const REPETITIVE_FREQUENCY_MARKERS = [
    '又一次', '再一次', '再次', '又', '再', '重复', '屡次', '屡屡',
    '再三', '一再', '频频', '频繁'
];

const DIALOGUE_CHARS = new Set(['"', '"', '「', '」', '『', '』', '“', '”']);

const DESCRIPTION_WORDS = [
    '看到', '听到', '闻到', '尝到', '摸到', '感觉', '仿佛', '似乎',
    '好像', '犹如', '宛如', '如同', '映入眼帘', '尽收眼底', '眺望',
    '凝视', '注视', '环视', '打量', '端详', '审视', '观察'
];

interface StructureTemplateDef {
    type: StructureTemplateType;
    name: string;
    nodes: Array<{
        name: string;
        position: number;
        tolerance: number;
        keywords: string[];
    }>;
}

const STRUCTURE_TEMPLATES: StructureTemplateDef[] = [
    {
        type: 'three_act',
        name: '三幕式',
        nodes: [
            {
                name: '建置',
                position: 0.12,
                tolerance: 0.12,
                keywords: ['开篇', '世界观', '登场', '背景', '初始', '开始', '介绍', '出生', '起源']
            },
            {
                name: '对抗',
                position: 0.5,
                tolerance: 0.25,
                keywords: ['冲突', '对抗', '战斗', '挑战', '危机', '斗争', '矛盾', '对决', '敌人', '困难']
            },
            {
                name: '解决',
                position: 0.9,
                tolerance: 0.1,
                keywords: ['解决', '收束', '结局', '圆满', '落幕', '结束', '最终', '胜利', '收尾']
            }
        ]
    },
    {
        type: 'hero_journey',
        name: '英雄之旅',
        nodes: [
            { name: '日常世界', position: 0.05, tolerance: 0.05, keywords: ['日常', '平凡', '生活', '家乡', '故乡'] },
            { name: '冒险召唤', position: 0.1, tolerance: 0.05, keywords: ['冒险', '召唤', '使命', '任务', '出发'] },
            { name: '拒绝召唤', position: 0.15, tolerance: 0.05, keywords: ['拒绝', '犹豫', '不愿', '害怕', '迟疑'] },
            { name: '导师相遇', position: 0.2, tolerance: 0.05, keywords: ['导师', '师父', '师傅', '老师', '前辈', '传授'] },
            { name: '跨越门槛', position: 0.25, tolerance: 0.05, keywords: ['出发', '启程', '踏入', '进入', '离开', '踏上'] },
            { name: '考验盟友敌人', position: 0.35, tolerance: 0.08, keywords: ['考验', '盟友', '朋友', '敌人', '伙伴', '队友'] },
            { name: '接近深处', position: 0.5, tolerance: 0.08, keywords: ['深入', '深处', '秘境', '洞穴', '黑暗', '危险'] },
            { name: '严峻考验', position: 0.65, tolerance: 0.08, keywords: ['考验', '危机', '生死', '险境', '绝境', '苦战'] },
            { name: '获得奖赏', position: 0.75, tolerance: 0.05, keywords: ['奖赏', '奖励', '获得', '收获', '得到', '宝物'] },
            { name: '回归之路', position: 0.85, tolerance: 0.05, keywords: ['回归', '回去', '返程', '返回', '回头'] },
            { name: '复活', position: 0.92, tolerance: 0.04, keywords: ['复活', '重生', '蜕变', '觉醒', '突破', '涅槃'] },
            { name: '携万能药回归', position: 0.97, tolerance: 0.03, keywords: ['回归', '带回', '万能药', '拯救', '救赎', '解药'] }
        ]
    },
    {
        type: 'kishotenketsu',
        name: '起承转合',
        nodes: [
            { name: '起', position: 0.12, tolerance: 0.12, keywords: ['开篇', '登场', '背景', '初始', '开始', '介绍'] },
            { name: '承', position: 0.37, tolerance: 0.12, keywords: ['发展', '推进', '升级', '展开', '延续', '深入'] },
            { name: '转', position: 0.62, tolerance: 0.12, keywords: ['转折', '高潮', '反转', '变故', '爆发', '危机'] },
            { name: '合', position: 0.87, tolerance: 0.12, keywords: ['结局', '收尾', '落幕', '结束', '圆满', '解决'] }
        ]
    },
    {
        type: 'save_the_cat',
        name: '救猫咪',
        nodes: [
            { name: '开场画面', position: 0.02, tolerance: 0.04, keywords: ['画面', '场景', '开篇', '开头', '序幕'] },
            { name: '主题陈述', position: 0.05, tolerance: 0.03, keywords: ['主题', '道理', '意义', '价值', '信念'] },
            { name: '布局', position: 0.1, tolerance: 0.05, keywords: ['布局', '铺垫', '设定', '背景', '环境'] },
            { name: '触发事件', position: 0.15, tolerance: 0.05, keywords: ['触发', '突然', '变故', '意外', '发生', '出现'] },
            { name: '犹豫', position: 0.2, tolerance: 0.04, keywords: ['犹豫', '迟疑', '纠结', '挣扎', '不愿'] },
            { name: '第二幕开始', position: 0.25, tolerance: 0.05, keywords: ['进入', '踏上', '开始', '启程', '出发'] },
            { name: 'B故事', position: 0.3, tolerance: 0.05, keywords: ['感情', '友情', '爱情', '副线', '另一条'] },
            { name: '乐趣游戏', position: 0.4, tolerance: 0.08, keywords: ['乐趣', '冒险', '探索', '体验', '奇遇'] },
            { name: '中点', position: 0.5, tolerance: 0.05, keywords: ['中点', '转折', '变化', '升级', '提升'] },
            { name: '坏人逼近', position: 0.6, tolerance: 0.06, keywords: ['坏人', '敌人', '反派', '对手', '逼近', '威胁'] },
            { name: '一无所有', position: 0.7, tolerance: 0.05, keywords: ['失去', '一无所有', '失败', '绝望', '崩溃', '跌入谷底'] },
            { name: '灵魂黑夜', position: 0.75, tolerance: 0.04, keywords: ['黑夜', '黑暗', '反思', '绝望', '痛苦', '挣扎'] },
            { name: '第三幕开始', position: 0.8, tolerance: 0.04, keywords: ['觉醒', '觉悟', '重新', '振作'] },
            { name: '高潮', position: 0.9, tolerance: 0.05, keywords: ['高潮', '对决', '决战', '最终', '巅峰', '胜负'] },
            { name: '终场画面', position: 0.97, tolerance: 0.03, keywords: ['终场', '结局', '落幕', '圆满', '结束', '尾声'] }
        ]
    },
    {
        type: 'webnovel_formula',
        name: '网文公式',
        nodes: [
            { name: '穿越/重生', position: 0.03, tolerance: 0.04, keywords: ['穿越', '重生', '转世', '降生', '醒来', '异世界'] },
            { name: '金手指激活', position: 0.07, tolerance: 0.04, keywords: ['系统', '金手指', '觉醒', '激活', '解锁', '开启', '外挂', '签到'] },
            { name: '初次冲突', position: 0.15, tolerance: 0.05, keywords: ['冲突', '挑衅', '敌人', '对手', '羞辱', '为难'] },
            { name: '打脸', position: 0.25, tolerance: 0.05, keywords: ['打脸', '震惊', '不可思议', '难以置信', '出乎意料', '反转'] },
            { name: '升级', position: 0.4, tolerance: 0.1, keywords: ['升级', '突破', '进阶', '提升', '变强', '修炼', '境界'] },
            { name: '大高潮', position: 0.6, tolerance: 0.1, keywords: ['高潮', '决战', '对决', '巅峰', '激战', '大战'] },
            { name: '转折', position: 0.75, tolerance: 0.05, keywords: ['转折', '变故', '反转', '意外', '转折点'] },
            { name: '终极对决', position: 0.9, tolerance: 0.08, keywords: ['终极', '最终', '最后', '决战', '最强', '终战'] }
        ]
    }
];

/**
 * 结构拆解器：三线、叙事时间性与模板匹配。
 */
export class StructureDeconstructor {
    private mainLineSet: Set<string>;
    private subLineSet: Set<string>;
    private romanceSet: Set<string>;
    private vectorEnhancer?: VectorEnhancer;
    /** 可选的 LLM 增强器（AR77 缺陷 220）；未注入时保持纯统计行为。 */
    private llmEnhancer?: LLMEnhancer;
    private readonly vectorThreshold = 0.3;
    private readonly keywordWeight = 0.5;
    private readonly vectorWeight = 0.5;

    constructor(vectorEnhancer?: VectorEnhancer) {
        this.mainLineSet = new Set(MAIN_LINE_KEYWORDS);
        this.subLineSet = new Set(SUB_LINE_KEYWORDS);
        this.romanceSet = new Set(ROMANCE_KEYWORDS);
        this.vectorEnhancer = vectorEnhancer;
    }

    /**
     * 注入 LLM 增强器（AR77 缺陷 220）。
     *
     * @param enhancer - LLMEnhancer 实例；不注入则走纯统计
     */
    setLLMEnhancer(enhancer?: LLMEnhancer): void {
        this.llmEnhancer = enhancer;
    }

    /**
     * 分析。
     * @param text - 文本内容
      * @returns StructureAnalysisResult 实例
     */
    async analyze(text: string): Promise<StructureAnalysisResult> {
        if (!text || text.length === 0) {
            return this.getEmptyResult();
        }

        const totalLength = text.length;
        const rhythmUnits = this.detectRhythmUnits(text, totalLength);
        const chapters = rhythmUnits.filter(u => u.level === 'chapter');
        const volumes = rhythmUnits.filter(u => u.level === 'volume');
        await yieldToUI();

        const qcchSegments = this.detectQCCHSegments(text, totalLength, chapters);
        const threeLineStructure = this.analyzeThreeLineStructure(text, totalLength, chapters);
        await yieldToUI();

        const narrativeTemporality = this.analyzeNarrativeTemporality(text, totalLength);
        await yieldToUI();

        const templateMatch = this.matchStructureTemplates(text, totalLength, qcchSegments);
        await yieldToUI();

        const structureType = this.determineStructureType(qcchSegments, rhythmUnits);

        const totalWordCount = countCjkWordsAndNumbers(text);
        const chapterCount = chapters.length;
        const avgChapterWordCount = chapterCount > 0
            ? Math.round(chapters.reduce((sum, c) => sum + c.wordCount, 0) / chapterCount)
            : 0;

        const result: StructureAnalysisResult = {
            qcchSegments,
            rhythmUnits,
            threeLineStructure,
            structureType,
            stats: {
                volumeCount: volumes.length,
                chapterCount,
                avgChapterWordCount,
                totalWordCount
            },
            narrativeTemporality,
            templateMatch
        };

        // AR77 缺陷 220：LLM 复核叙事顺序（未注入 enhancer 时完全保持规则结果）。
        return this.llmEnhancer
            ? reviewStructureOrderWithLLM(this.llmEnhancer, result, text).catch((e: unknown) => {
                log.warn('[StructureDeconstructor] LLM 叙事顺序复核失败，保留规则结果:', e);
                return result;
            })
            : result;
    }

    /**
     * analyzeWithVector 方法。
     * @param text - 文本内容
      * @returns StructureAnalysisResult 实例
     */
    async analyzeWithVector(text: string): Promise<StructureAnalysisResult> {
        const baseResult = await this.analyze(text);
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
     * @param fullText - 全文；传入时替代抽样文本切段，保证段落索引/比例与全文一致（缺陷 162）
     * @returns 增强后的结果；向量不可用时原样返回
     */
    async enhanceWithVector(baseResult: StructureAnalysisResult, text: string, fullText?: string): Promise<StructureAnalysisResult> {
        if (!this.vectorEnhancer || !text || text.length === 0) {
            return baseResult;
        }

        try {
            const available = await this.vectorEnhancer.isAvailable();
            if (!available) {
                log.warn('[StructureDeconstructor] 向量模型不可用，返回纯统计结果');
                return baseResult;
            }
        } catch (e) {
            log.warn('[StructureDeconstructor] 向量增强不可用，降级为纯统计', e);
            return baseResult;
        }

        let enhancedResult = { ...baseResult };

        try {
            await yieldToUI();
            enhancedResult.threeLineStructure = await this.enhanceThreeLineStructure(text, baseResult, fullText);
        } catch (e) {
            log.warn('[StructureDeconstructor] 三线结构向量增强失败', e);
        }

        try {
            await yieldToUI();
            enhancedResult.qcchSegments = await this.enhanceQCCHSegments(text, baseResult, fullText);
        } catch (e) {
            log.warn('[StructureDeconstructor] 起承转合向量增强失败', e);
        }

        try {
            await yieldToUI();
            enhancedResult.structureType = await this.enhanceStructureType(text, baseResult);
        } catch (e) {
            log.warn('[StructureDeconstructor] 结构类型向量增强失败', e);
        }

        return enhancedResult;
    }

    /**
     * 三线结构向量增强。
     *
     * @param text - 原文（抽样文本亦可）
     * @param baseResult - 纯统计结果
     * @param fullText - 全文；传入时优先用它切段，保证段落比例与全文一致
     * @returns 三线结构判定
     */
    private async enhanceThreeLineStructure(
        text: string,
        baseResult: StructureAnalysisResult,
        fullText?: string,
    ): Promise<ThreeLineStructure> {
        const paragraphs = splitParagraphsWithoutTitles(fullText ?? text);
        if (paragraphs.length < 5) return baseResult.threeLineStructure;

        const MAX_SEGMENTS = 50;
        const MAX_SEGMENT_CHARS = 2000;
        const segmentSize = Math.max(1, Math.floor(paragraphs.length / 15));
        let segments: string[] = [];
        let positions: number[] = [];

        for (let i = 0; i < paragraphs.length; i += segmentSize) {
            const endIdx = Math.min(i + segmentSize, paragraphs.length);
            let segmentText = paragraphs.slice(i, endIdx).join(' ');
            if (segmentText.length > MAX_SEGMENT_CHARS) {
                segmentText = segmentText.slice(0, MAX_SEGMENT_CHARS);
            }
            if (segmentText.length > 0) {
                segments.push(segmentText);
                positions.push(i / paragraphs.length);
            }
        }

        // 分段数硬上限 50，超出时均匀采样
        if (segments.length > MAX_SEGMENTS) {
            const sampledSegments: string[] = [];
            const sampledPositions: number[] = [];
            const step = segments.length / MAX_SEGMENTS;
            for (let i = 0; i < MAX_SEGMENTS; i++) {
                const idx = Math.min(segments.length - 1, Math.floor(i * step));
                sampledSegments.push(segments[idx]);
                sampledPositions.push(positions[idx]);
            }
            segments = sampledSegments;
            positions = sampledPositions;
        }

        if (segments.length === 0) return baseResult.threeLineStructure;

        const allTexts = [MAIN_LINE_REFERENCE, SUB_LINE_REFERENCE, ROMANCE_LINE_REFERENCE, ...segments];
        const allVectors = await this.vectorEnhancer!.embedTexts(allTexts);

        const mainRefVec = allVectors[0];
        const subRefVec = allVectors[1];
        const romanceRefVec = allVectors[2];
        const segmentVectors = allVectors.slice(3);

        const mainLineScores: Array<{ position: number; score: number }> = [];
        const subLineScores: Array<{ position: number; score: number }> = [];
        const romanceLineScores: Array<{ position: number; score: number }> = [];

        for (let i = 0; i < segments.length; i++) {
            const segVec = segmentVectors[i];
            const mainSim = this.vectorEnhancer!.cosineSimilarity(segVec, mainRefVec);
            const subSim = this.vectorEnhancer!.cosineSimilarity(segVec, subRefVec);
            const romanceSim = this.vectorEnhancer!.cosineSimilarity(segVec, romanceRefVec);

            const maxSim = Math.max(mainSim, subSim, romanceSim);
            const normMain = maxSim > 0 ? mainSim / maxSim : 0;
            const normSub = maxSim > 0 ? subSim / maxSim : 0;
            const normRomance = maxSim > 0 ? romanceSim / maxSim : 0;

            mainLineScores.push({ position: positions[i], score: this.clamp01(normMain) });
            subLineScores.push({ position: positions[i], score: this.clamp01(normSub) });
            romanceLineScores.push({ position: positions[i], score: this.clamp01(normRomance) });
        }

        const mainKeyNodes = this.extractKeyNodes(mainLineScores, '主线（语义增强）');
        const subKeyNodes = this.extractKeyNodes(subLineScores, '副线（语义增强）');
        const romanceKeyNodes = this.extractKeyNodes(romanceLineScores, '感情线（语义增强）');

        const mainAvg = mainLineScores.reduce((a, b) => a + b.score, 0) / mainLineScores.length;
        const subAvg = subLineScores.reduce((a, b) => a + b.score, 0) / subLineScores.length;
        const romanceAvg = romanceLineScores.reduce((a, b) => a + b.score, 0) / romanceLineScores.length;

        return {
            mainLine: {
                description: `主线强度：${(mainAvg * 100).toFixed(1)}%，共 ${mainKeyNodes.length} 个关键节点（语义增强）`,
                keyNodes: mainKeyNodes
            },
            subLine: {
                description: `副线强度：${(subAvg * 100).toFixed(1)}%，共 ${subKeyNodes.length} 个关键节点（语义增强）`,
                keyNodes: subKeyNodes
            },
            romanceLine: {
                description: `感情线强度：${(romanceAvg * 100).toFixed(1)}%，共 ${romanceKeyNodes.length} 个关键节点（语义增强）`,
                keyNodes: romanceKeyNodes
            }
        };
    }

    private async enhanceQCCHSegments(
        text: string,
        baseResult: StructureAnalysisResult,
        fullText?: string,
    ): Promise<QCCHSegment[]> {
        if (baseResult.qcchSegments.length === 0) return baseResult.qcchSegments;

        const chapters = baseResult.rhythmUnits.filter(u => u.level === 'chapter');
        if (chapters.length === 0) return baseResult.qcchSegments;

        const MAX_CHAPTERS = 50;
        const MAX_CHAPTER_CHARS = 2000;
        let chapterTexts: string[] = [];
        let chapterPositions: number[] = [];

        for (const chapter of chapters) {
            const source = fullText ?? text;
            const startIdx = Math.floor(chapter.startPosition * source.length);
            const endIdx = Math.floor(chapter.endPosition * source.length);
            let chapterText = source.substring(startIdx, endIdx);
            if (chapterText.length > MAX_CHAPTER_CHARS) {
                chapterText = chapterText.slice(0, MAX_CHAPTER_CHARS);
            }
            if (chapterText.length > 0) {
                chapterTexts.push(chapterText);
                chapterPositions.push(chapter.startPosition);
            }
        }

        // 章节数硬上限 50，超出时均匀采样
        if (chapterTexts.length > MAX_CHAPTERS) {
            const sampledTexts: string[] = [];
            const sampledPositions: number[] = [];
            const step = chapterTexts.length / MAX_CHAPTERS;
            for (let i = 0; i < MAX_CHAPTERS; i++) {
                const idx = Math.min(chapterTexts.length - 1, Math.floor(i * step));
                sampledTexts.push(chapterTexts[idx]);
                sampledPositions.push(chapterPositions[idx]);
            }
            chapterTexts = sampledTexts;
            chapterPositions = sampledPositions;
        }

        if (chapterTexts.length === 0) return baseResult.qcchSegments;

        const refTexts = QCCH_REFERENCES.map(r => r.text);
        const allTexts = [...refTexts, ...chapterTexts];
        const allVectors = await this.vectorEnhancer!.embedTexts(allTexts);

        const refVectors = allVectors.slice(0, refTexts.length);
        const chapterVectors = allVectors.slice(refTexts.length);

        const chapterQCCHScores: Array<{ position: number; scores: number[] }> = [];
        for (let i = 0; i < chapterTexts.length; i++) {
            const scores: number[] = [];
            for (let j = 0; j < refVectors.length; j++) {
                scores.push(this.vectorEnhancer!.cosineSimilarity(chapterVectors[i], refVectors[j]));
            }
            chapterQCCHScores.push({ position: chapterPositions[i], scores });
        }

        chapterQCCHScores.sort((a, b) => a.position - b.position);


        let qiEnd = baseResult.qcchSegments[0].endPosition;
        let chengEnd = baseResult.qcchSegments[1].endPosition;
        let zhuanEnd = baseResult.qcchSegments[2].endPosition;

        const qiScores = chapterQCCHScores.map(c => c.scores[0]);
        const chengScores = chapterQCCHScores.map(c => c.scores[1]);
        const zhuanScores = chapterQCCHScores.map(c => c.scores[2]);
        const heScores = chapterQCCHScores.map(c => c.scores[3]);

        const qiChengCrossing = this.findScoreCrossing(qiScores, chengScores, chapterQCCHScores);
        if (qiChengCrossing !== null && qiChengCrossing > 0.05 && qiChengCrossing < 0.4) {
            qiEnd = qiChengCrossing;
        }

        const chengZhuanCrossing = this.findScoreCrossing(chengScores, zhuanScores, chapterQCCHScores);
        if (chengZhuanCrossing !== null && chengZhuanCrossing > qiEnd + 0.1 && chengZhuanCrossing < 0.7) {
            chengEnd = chengZhuanCrossing;
        }

        const zhuanHeCrossing = this.findScoreCrossing(zhuanScores, heScores, chapterQCCHScores);
        if (zhuanHeCrossing !== null && zhuanHeCrossing > chengEnd + 0.1 && zhuanHeCrossing < 0.95) {
            zhuanEnd = zhuanHeCrossing;
        }

        qiEnd = this.clamp01(qiEnd);
        chengEnd = this.clamp01(Math.max(qiEnd + 0.05, chengEnd));
        zhuanEnd = this.clamp01(Math.max(chengEnd + 0.05, zhuanEnd));

        const qiChapterRange = this.findChapterRange(0, qiEnd, chapters);
        const chengChapterRange = this.findChapterRange(qiEnd, chengEnd, chapters);
        const zhuanChapterRange = this.findChapterRange(chengEnd, zhuanEnd, chapters);
        const heChapterRange = this.findChapterRange(zhuanEnd, 1, chapters);

        return [
            {
                type: '起',
                startPosition: 0,
                endPosition: qiEnd,
                chapterRange: qiChapterRange,
                description: '起：开篇铺垫，世界观建立，人物登场，初始冲突引入（语义增强）'
            },
            {
                type: '承',
                startPosition: qiEnd,
                endPosition: chengEnd,
                chapterRange: chengChapterRange,
                description: '承：剧情发展，主线推进，矛盾升级，人物关系展开（语义增强）'
            },
            {
                type: '转',
                startPosition: chengEnd,
                endPosition: zhuanEnd,
                chapterRange: zhuanChapterRange,
                description: '转：高潮转折，核心冲突爆发，剧情反转，全书最高潮（语义增强）'
            },
            {
                type: '合',
                startPosition: zhuanEnd,
                endPosition: 1,
                chapterRange: heChapterRange,
                description: '合：结局收尾，冲突解决，人物归宿，余韵悠长（语义增强）'
            }
        ];
    }

    private findScoreCrossing(
        scoresA: number[],
        scoresB: number[],
        positions: Array<{ position: number; scores: number[] }>
    ): number | null {
        if (scoresA.length !== scoresB.length || scoresA.length < 3) return null;

        for (let i = 1; i < scoresA.length; i++) {
            if (scoresA[i - 1] >= scoresB[i - 1] && scoresA[i] < scoresB[i]) {
                const t = (scoresB[i - 1] - scoresA[i - 1]) / ((scoresA[i] - scoresA[i - 1]) - (scoresB[i] - scoresB[i - 1]) + 1e-10);
                const pos = positions[i - 1].position + t * (positions[i].position - positions[i - 1].position);
                return this.clamp01(pos);
            }
        }
        return null;
    }

    private async enhanceStructureType(
        text: string,
        baseResult: StructureAnalysisResult
    ): Promise<string> {
        const sampleText = text.slice(0, Math.min(3000, text.length));
        if (sampleText.length < 100) return baseResult.structureType;

        const refTexts = STRUCTURE_TYPE_REFERENCES.map(r => r.text);
        const allTexts = [...refTexts, sampleText];
        const allVectors = await this.vectorEnhancer!.embedTexts(allTexts);

        const refVectors = allVectors.slice(0, refTexts.length);
        const sampleVec = allVectors[allVectors.length - 1];

        let bestType = baseResult.structureType;
        let bestScore = -1;

        for (let i = 0; i < STRUCTURE_TYPE_REFERENCES.length; i++) {
            const score = this.vectorEnhancer!.cosineSimilarity(sampleVec, refVectors[i]);
            if (score > bestScore) {
                bestScore = score;
                bestType = STRUCTURE_TYPE_REFERENCES[i].type;
            }
        }

        if (bestScore >= this.vectorThreshold) {
            return `${bestType}（语义确认）`;
        }
        return baseResult.structureType;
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
        const filePath = kbBookStructureBreakdownFile(bookName, baseDir);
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
        result: StructureAnalysisResult,
        baseDir?: string
    ): Promise<void> {
        const filePath = kbBookStructureBreakdownFile(bookName, baseDir);

        const frontmatter = this.buildFrontmatter(result);
        const body = this.buildMarkdownBody(result, bookName);
        // AR77 缺陷 235：frontmatter 走体积保护（超 128KB 时截断超大数组）。
        // 旧实现把全量数据序列化进 frontmatter，实测单文件最大 3.7MB。
        const content = buildGuardedReport(JSON.parse(frontmatter), body);

        // 用户可见分析报告：必须走 vault 索引写入，adapter.write 不触发 metadataCache。
        await writeVaultText(app as unknown as import('obsidian').App, filePath, content);
    }

    private getEmptyResult(): StructureAnalysisResult {
        return {
            qcchSegments: [],
            rhythmUnits: [],
            threeLineStructure: {
                mainLine: { description: '', keyNodes: [] },
                subLine: { description: '', keyNodes: [] },
                romanceLine: { description: '', keyNodes: [] }
            },
            structureType: '未知结构',
            stats: {
                volumeCount: 0,
                chapterCount: 0,
                avgChapterWordCount: 0,
                totalWordCount: 0
            },
            narrativeTemporality: {
                order: {
                    type: 'chronological',
                    flashbacks: [],
                    flashforwards: [],
                    confidence: 0
                },
                duration: {
                    distribution: { scene: 0, summary: 0, pause: 0, ellipsis: 0, stretch: 0 },
                    dominantType: 'summary',
                    description: '文本为空，无法分析时长分布'
                },
                frequency: {
                    type: 'singulative',
                    repetitiveEvents: [],
                    description: '文本为空，无法分析频率'
                },
                description: '文本为空，无法分析叙事时序'
            },
            templateMatch: {
                bestMatch: {
                    template: 'custom',
                    matchScore: 0,
                    matchedNodes: [],
                    missingNodes: [],
                    description: '文本为空，无法匹配模板'
                },
                allMatches: [],
                description: '文本为空，无法匹配模板'
            }
        };
    }

    private detectRhythmUnits(text: string, totalLength: number): RhythmUnit[] {
        const units: RhythmUnit[] = [];

        const volumePattern = /第[一二三四五六七八九十百千零\d]+卷[^\n\r]*/g;
        const chapterPattern = /第[一二三四五六七八九十百千零\d]+章[^\n\r]*/g;
        const sectionPattern = /第[一二三四五六七八九十百千零\d]+节[^\n\r]*/g;

        const volumes = this.extractUnits(text, volumePattern, 'volume', totalLength);
        const chapters = this.extractUnits(text, chapterPattern, 'chapter', totalLength);
        const sections = this.extractUnits(text, sectionPattern, 'section', totalLength);

        units.push(...volumes, ...chapters, ...sections);
        units.sort((a, b) => a.startPosition - b.startPosition);

        return units;
    }

    private extractUnits(
        text: string,
        pattern: RegExp,
        level: 'volume' | 'chapter' | 'section',
        totalLength: number
    ): RhythmUnit[] {
        const units: RhythmUnit[] = [];
        let match;
        let index = 0;

        const matches: { startIndex: number; endIndex: number; title: string }[] = [];
        while ((match = pattern.exec(text)) !== null) {
            matches.push({
                startIndex: match.index,
                endIndex: match.index + match[0].length,
                title: match[0].trim()
            });
        }

        for (let i = 0; i < matches.length; i++) {
            const m = matches[i];
            const startPos = totalLength > 0 ? m.startIndex / totalLength : 0;
            const endPos = i < matches.length - 1
                ? (totalLength > 0 ? matches[i + 1].startIndex / totalLength : 0)
                : 1;

            const unitStart = m.startIndex;
            const unitEnd = i < matches.length - 1 ? matches[i + 1].startIndex : text.length;
            const unitText = text.substring(unitStart, unitEnd);
            const wordCount = countCjkWordsAndNumbers(unitText);

            units.push({
                level,
                index: index++,
                title: m.title,
                startPosition: this.clamp01(startPos),
                endPosition: this.clamp01(endPos),
                wordCount
            });
        }

        return units;
    }

    private detectQCCHSegments(
        text: string,
        totalLength: number,
        chapters: RhythmUnit[]
    ): QCCHSegment[] {
        const segments: QCCHSegment[] = [];
        const paragraphs = splitParagraphsWithoutTitles(text);

        const rhythmCurve = this.calculateSimpleRhythmCurve(paragraphs, text, totalLength);

        if (rhythmCurve.length < 10) {
            return this.getDefaultQCCHSegments(chapters);
        }

        const rhythmValues = rhythmCurve.map(p => p.intensity);
        const mean = rhythmValues.reduce((a, b) => a + b, 0) / rhythmValues.length;
        const std = Math.sqrt(rhythmValues.reduce((a, b) => a + (b - mean) ** 2, 0) / rhythmValues.length);

        let qiEnd = 0.2;
        let chengEnd = 0.5;
        let zhuanEnd = 0.8;

        const firstQuarterAvg = rhythmValues.slice(0, Math.floor(rhythmValues.length * 0.25))
            .reduce((a, b) => a + b, 0) / Math.floor(rhythmValues.length * 0.25);
        const midAvg = rhythmValues.slice(Math.floor(rhythmValues.length * 0.25), Math.floor(rhythmValues.length * 0.5))
            .reduce((a, b) => a + b, 0) / Math.floor(rhythmValues.length * 0.25);

        const peakThreshold = mean + std * 0.5;
        const peakPoints = rhythmCurve.filter(p => p.intensity > peakThreshold);
        let peakPos = 0.75;
        if (peakPoints.length > 0) {
            const topPeaks = peakPoints.sort((a, b) => b.intensity - a.intensity)
                .slice(0, Math.max(1, Math.floor(peakPoints.length * 0.3)));
            peakPos = topPeaks.reduce((a, b) => a + b.position, 0) / topPeaks.length;
            peakPos = Math.max(0.5, Math.min(0.95, peakPos));
        }

        if (firstQuarterAvg < mean - std * 0.3) {
            qiEnd = 0.25;
        } else if (firstQuarterAvg > mean + std * 0.3) {
            qiEnd = 0.15;
        }

        if (midAvg > mean) {
            chengEnd = Math.min(0.45, peakPos - 0.2);
        } else {
            chengEnd = Math.min(0.55, peakPos - 0.15);
        }

        zhuanEnd = Math.min(0.95, peakPos + 0.1);

        const qiChapterRange = this.findChapterRange(0, qiEnd, chapters);
        const chengChapterRange = this.findChapterRange(qiEnd, chengEnd, chapters);
        const zhuanChapterRange = this.findChapterRange(chengEnd, zhuanEnd, chapters);
        const heChapterRange = this.findChapterRange(zhuanEnd, 1, chapters);

        segments.push({
            type: '起',
            startPosition: 0,
            endPosition: qiEnd,
            chapterRange: qiChapterRange,
            description: '起：开篇铺垫，世界观建立，人物登场，初始冲突引入'
        });

        segments.push({
            type: '承',
            startPosition: qiEnd,
            endPosition: chengEnd,
            chapterRange: chengChapterRange,
            description: '承：剧情发展，主线推进，矛盾升级，人物关系展开'
        });

        segments.push({
            type: '转',
            startPosition: chengEnd,
            endPosition: zhuanEnd,
            chapterRange: zhuanChapterRange,
            description: '转：高潮转折，核心冲突爆发，剧情反转，全书最高潮'
        });

        segments.push({
            type: '合',
            startPosition: zhuanEnd,
            endPosition: 1,
            chapterRange: heChapterRange,
            description: '合：结局收尾，冲突解决，人物归宿，余韵悠长'
        });

        return segments;
    }

    private getDefaultQCCHSegments(chapters: RhythmUnit[]): QCCHSegment[] {
        const total = chapters.length;
        return [
            {
                type: '起',
                startPosition: 0,
                endPosition: 0.2,
                chapterRange: total > 0 ? [0, Math.floor(total * 0.2)] : undefined,
                description: '起：开篇铺垫，世界观建立，人物登场，初始冲突引入'
            },
            {
                type: '承',
                startPosition: 0.2,
                endPosition: 0.5,
                chapterRange: total > 0 ? [Math.floor(total * 0.2), Math.floor(total * 0.5)] : undefined,
                description: '承：剧情发展，主线推进，矛盾升级，人物关系展开'
            },
            {
                type: '转',
                startPosition: 0.5,
                endPosition: 0.8,
                chapterRange: total > 0 ? [Math.floor(total * 0.5), Math.floor(total * 0.8)] : undefined,
                description: '转：高潮转折，核心冲突爆发，剧情反转，全书最高潮'
            },
            {
                type: '合',
                startPosition: 0.8,
                endPosition: 1,
                chapterRange: total > 0 ? [Math.floor(total * 0.8), total - 1] : undefined,
                description: '合：结局收尾，冲突解决，人物归宿，余韵悠长'
            }
        ];
    }

    private findChapterRange(
        startPos: number,
        endPos: number,
        chapters: RhythmUnit[]
    ): [number, number] | undefined {
        if (chapters.length === 0) return undefined;

        let startIdx = 0;
        let endIdx = chapters.length - 1;

        for (let i = 0; i < chapters.length; i++) {
            if (chapters[i].startPosition >= startPos) {
                startIdx = i;
                break;
            }
        }

        for (let i = chapters.length - 1; i >= 0; i--) {
            if (chapters[i].endPosition <= endPos) {
                endIdx = i;
                break;
            }
        }

        return [startIdx, endIdx];
    }

    private calculateSimpleRhythmCurve(
        paragraphs: string[],
        fullText: string,
        totalLength: number
    ): Array<{ position: number; intensity: number }> {
        const curve: Array<{ position: number; intensity: number }> = [];
        let charOffset = 0;

        for (let i = 0; i < paragraphs.length; i++) {
            const para = paragraphs[i];
            const paraStart = fullText.indexOf(para, charOffset);
            const position = totalLength > 0 ? paraStart / totalLength : 0;
            const wordCount = countCjkWordsAndNumbers(para);

            const emotionIntensity = this.calculateEmotionIntensity(para, wordCount);
            const actionDensity = this.calculateActionDensity(para, wordCount);
            const intensity = 0.6 * emotionIntensity + 0.4 * actionDensity;

            curve.push({
                position: this.clamp01(position),
                intensity: this.clamp01(intensity)
            });

            charOffset = paraStart + para.length;
        }

        return this.smoothSimpleCurve(curve);
    }

    private smoothSimpleCurve(
        curve: Array<{ position: number; intensity: number }>
    ): Array<{ position: number; intensity: number }> {
        if (curve.length < 3) return curve;

        const smoothed: Array<{ position: number; intensity: number }> = [];
        const windowSize = Math.min(5, Math.floor(curve.length / 10));

        for (let i = 0; i < curve.length; i++) {
            let sumIntensity = 0;
            let count = 0;

            for (let j = Math.max(0, i - windowSize); j <= Math.min(curve.length - 1, i + windowSize); j++) {
                const weight = 1 - Math.abs(j - i) / (windowSize + 1);
                sumIntensity += curve[j].intensity * weight;
                count += weight;
            }

            smoothed.push({
                position: curve[i].position,
                intensity: sumIntensity / count
            });
        }

        return smoothed;
    }

    private analyzeThreeLineStructure(
        text: string,
        totalLength: number,
        chapters: RhythmUnit[]
    ): ThreeLineStructure {
        const paragraphs = splitParagraphsWithoutTitles(text);
        const segmentCount = Math.max(10, Math.floor(paragraphs.length / 20));

        const mainLineScores: Array<{ position: number; score: number }> = [];
        const subLineScores: Array<{ position: number; score: number }> = [];
        const romanceLineScores: Array<{ position: number; score: number }> = [];

        const segmentSize = Math.max(1, Math.floor(paragraphs.length / segmentCount));

        for (let i = 0; i < segmentCount; i++) {
            const startIdx = i * segmentSize;
            const endIdx = Math.min(startIdx + segmentSize, paragraphs.length);
            const segmentParas = paragraphs.slice(startIdx, endIdx);
            const segmentText = segmentParas.join(' ');
            const wordCount = countCjkWordsAndNumbers(segmentText);

            const position = ((startIdx + endIdx) / 2) / paragraphs.length;

            // AR77 缺陷 219：三线强度改为**千分比**，不再「单次命中即满分」。
            //
            // 旧公式 `命中数 / max(wordCount * 0.02, 1)`：
            // 一个 19 字段落里命中 1 个主线词 → 1 / (19*0.02=0.38) = 2.6 → clamp 到 1.0。
            // 实测纯环境描写（零情节）也能得到「主线强度 100%」。
            //
            // 新公式：`命中数 / 字数 * 1000`（每千字命中数），再按 20/千字 归一。
            // 20/千字 = 每 50 字出现 1 次关键词，这是「这条线确实存在」的合理下限。
            const LINE_DENSITY_FULL = 20;
            const perKilo = (hits: number): number =>
                wordCount > 0 ? (hits / wordCount) * 1000 : 0;
            const normalizeLine = (hits: number): number =>
                this.clamp01(perKilo(hits) / LINE_DENSITY_FULL);

            const mainScore = normalizeLine(this.countWordOccurrences(segmentText, this.mainLineSet));
            const subScore = normalizeLine(this.countWordOccurrences(segmentText, this.subLineSet));
            const romanceScore = normalizeLine(this.countWordOccurrences(segmentText, this.romanceSet));

            mainLineScores.push({ position, score: mainScore });
            subLineScores.push({ position, score: subScore });
            romanceLineScores.push({ position, score: romanceScore });
        }

        const mainKeyNodes = this.extractKeyNodes(mainLineScores, '主线');
        const subKeyNodes = this.extractKeyNodes(subLineScores, '副线');
        const romanceKeyNodes = this.extractKeyNodes(romanceLineScores, '感情线');

        const mainAvg = mainLineScores.reduce((a, b) => a + b.score, 0) / mainLineScores.length;
        const subAvg = subLineScores.reduce((a, b) => a + b.score, 0) / subLineScores.length;
        const romanceAvg = romanceLineScores.reduce((a, b) => a + b.score, 0) / romanceLineScores.length;

        return {
            mainLine: {
                description: `主线强度：${(mainAvg * 100).toFixed(1)}%，共 ${mainKeyNodes.length} 个关键节点`,
                keyNodes: mainKeyNodes
            },
            subLine: {
                description: `副线强度：${(subAvg * 100).toFixed(1)}%，共 ${subKeyNodes.length} 个关键节点`,
                keyNodes: subKeyNodes
            },
            romanceLine: {
                description: `感情线强度：${(romanceAvg * 100).toFixed(1)}%，共 ${romanceKeyNodes.length} 个关键节点`,
                keyNodes: romanceKeyNodes
            }
        };
    }

    private extractKeyNodes(
        scores: Array<{ position: number; score: number }>,
        lineType: string
    ): Array<{ position: number; description: string }> {
        if (scores.length < 3) return [];

        // AR77 缺陷 219：**零信号不产出节点**。
        //
        // 旧实现无条件 push「起点」「终点」，于是纯环境描写也会得到
        // 「主线起点 / 主线终点」两个假节点，报告里看起来像有主线结构。
        // 判据：该线的平均分低于 MIN_LINE_SIGNAL 视为「没有这条线」。
        const MIN_LINE_SIGNAL = 0.05;
        const values = scores.map(s => s.score);
        const mean = values.reduce((a, b) => a + b, 0) / values.length;
        if (mean < MIN_LINE_SIGNAL) return [];

        const nodes: Array<{ position: number; description: string }> = [];
        const std = Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length);

        nodes.push({
            position: scores[0].position,
            description: `${lineType}起点`
        });

        const peakThreshold = mean + std * 0.5;
        let lastPeakPos = -1;

        for (let i = 1; i < scores.length - 1; i++) {
            const prev = scores[i - 1].score;
            const curr = scores[i].score;
            const next = scores[i + 1].score;

            if (curr > prev && curr > next && curr > peakThreshold) {
                if (lastPeakPos < 0 || scores[i].position - lastPeakPos > 0.15) {
                    nodes.push({
                        position: scores[i].position,
                        description: `${lineType}高潮点（强度：${(curr * 100).toFixed(0)}%）`
                    });
                    lastPeakPos = scores[i].position;
                }
            }
        }

        nodes.push({
            position: scores[scores.length - 1].position,
            description: `${lineType}终点`
        });

        return nodes;
    }

    private determineStructureType(
        qcchSegments: QCCHSegment[],
        rhythmUnits: RhythmUnit[]
    ): string {
        const volumes = rhythmUnits.filter(u => u.level === 'volume');
        const chapters = rhythmUnits.filter(u => u.level === 'chapter');

        if (volumes.length >= 3 && chapters.length >= 50) {
            return '长篇多卷结构';
        } else if (volumes.length >= 2 || chapters.length >= 30) {
            return '中长篇结构';
        } else if (chapters.length >= 10) {
            return '中篇结构';
        } else if (chapters.length >= 3) {
            return '短篇分章结构';
        } else {
            return '短篇单篇结构';
        }
    }

    private analyzeNarrativeTemporality(text: string, totalLength: number): NarrativeTemporalityResult {
        const paragraphs = splitParagraphsWithoutTitles(text);
        const analepticSet = new Set(ANALEPTIC_MARKERS);
        const prolepticSet = new Set(PROLEPTIC_MARKERS);

        const flashbacks: Array<{ position: number; targetPosition: number; description: string }> = [];
        const flashforwards: Array<{ position: number; targetPosition: number; description: string }> = [];

        let analepticCount = 0;
        let prolepticCount = 0;

        let charOffset = 0;
        for (const para of paragraphs) {
            const paraStart = charOffset === 0 ? text.indexOf(para, 0) : text.indexOf(para, Math.max(0, charOffset - 1));
            const safeStart = paraStart === -1 ? charOffset : paraStart;
            const position = totalLength > 0 ? safeStart / totalLength : 0;

            // AR77 缺陷 191：标记必须出现在**段落开头**才算叙事层的时间跳转。
            //
            // 旧实现只要段落任意位置命中就计一次，且按命中次数累加。
            // 实测《莽荒纪》前 50 万字：任意位置命中 136 段，
            // 段首 8 字内命中仅 32 段（收紧 76%）——噪声是
            // 「一如往昔」「当年你初露峥嵘」这类比喻/对话提及，
            // 它们不构成叙事层的闪回。同一段也只应算一次。
            const analepticLead = this.findLeadingMarker(para, analepticSet);
            const prolepticLead = this.findLeadingMarker(para, prolepticSet);

            if (analepticLead) {
                analepticCount += 1;
                const targetPosition = this.clamp01(position * 0.5);
                flashbacks.push({
                    position: this.clamp01(position),
                    targetPosition,
                    description: `倒叙：${analepticLead}`
                });
            }

            if (prolepticLead) {
                prolepticCount += 1;
                const targetPosition = this.clamp01((position + 1) / 2);
                flashforwards.push({
                    position: this.clamp01(position),
                    targetPosition,
                    description: `预叙：${prolepticLead}`
                });
            }

            charOffset = safeStart + para.length;
        }

        let orderType: NarrativeOrder;
        if (analepticCount > 0 && prolepticCount > 0) {
            orderType = 'mixed';
        } else if (analepticCount > 0) {
            orderType = 'analeptic';
        } else if (prolepticCount > 0) {
            orderType = 'proleptic';
        } else {
            orderType = 'chronological';
        }

        const totalMarkers = analepticCount + prolepticCount;
        // AR77 缺陷 191：confidence 不能只看绝对命中数。
        //
        // 旧公式 `min(1, totalMarkers / 20)` 在 20 个标记后恒为 1 ——
        // 30 万字的书有 39 个标记就给满信心，5 万字有 20 个也给满。
        // 改为「每 10 万字的标记密度」，再映射到 0-1：
        // 密度 ≥ 3/10 万字 视为高信心（这类书通常有大量明确闪回）。
        const densityPer100k = totalLength > 0
            ? (totalMarkers / totalLength) * 100_000
            : 0;
        const orderConfidence = totalMarkers > 0
            ? this.clamp01(densityPer100k / 3)
            : 0.5;

        const durationDistribution: Record<NarrativeDuration, number> = {
            scene: 0,
            summary: 0,
            pause: 0,
            ellipsis: 0,
            stretch: 0
        };

        const timeJumpWords = SHOW_TELL_WORDS.tell.timeJump;
        const timeJumpSet = new Set(timeJumpWords);
        const descriptionSet = new Set(DESCRIPTION_WORDS);
        const stretchSet = new Set(NARRATIVE_TEMPORALITY_WORDS.duration);

        for (const para of paragraphs) {
            const wordCount = countCjkWordsAndNumbers(para);
            const dialogueDensity = this.calculateDialogueDensity(para);
            const descriptionDensity = this.countWordOccurrences(para, descriptionSet) / Math.max(wordCount, 1);
            const timeJumpDensity = this.countWordOccurrences(para, timeJumpSet) / Math.max(wordCount, 1);
            const stretchDensity = this.countWordOccurrences(para, stretchSet) / Math.max(wordCount, 1);

            let type: NarrativeDuration;
            if (timeJumpDensity > 0.005) {
                type = 'ellipsis';
            } else if (dialogueDensity > 0.04) {
                type = 'scene';
            } else if (descriptionDensity > 0.03) {
                type = 'pause';
            } else if (stretchDensity > 0.01) {
                type = 'stretch';
            } else if (dialogueDensity < 0.005 && descriptionDensity < 0.01) {
                type = 'summary';
            } else {
                type = 'stretch';
            }
            durationDistribution[type]++;
        }

        const totalParagraphs = paragraphs.length;
        if (totalParagraphs > 0) {
            for (const key of Object.keys(durationDistribution) as NarrativeDuration[]) {
                durationDistribution[key] = durationDistribution[key] / totalParagraphs;
            }
        }

        let dominantType: NarrativeDuration = 'scene';
        let maxRatio = -1;
        for (const key of Object.keys(durationDistribution) as NarrativeDuration[]) {
            if (durationDistribution[key] > maxRatio) {
                maxRatio = durationDistribution[key];
                dominantType = key;
            }
        }

        const iterativeSet = new Set(ITERATIVE_FREQUENCY_MARKERS);
        const repetitiveSet = new Set(REPETITIVE_FREQUENCY_MARKERS);

        const repetitiveEvents: Array<{ description: string; count: number; position: number }> = [];
        let iterativeCount = 0;
        let repetitiveCount = 0;

        charOffset = 0;
        for (const para of paragraphs) {
            const paraStart = charOffset === 0 ? text.indexOf(para, 0) : text.indexOf(para, Math.max(0, charOffset - 1));
            const safeStart = paraStart === -1 ? charOffset : paraStart;
            const position = totalLength > 0 ? safeStart / totalLength : 0;

            const iterHits = this.countWordOccurrences(para, iterativeSet);
            const repHits = this.countWordOccurrences(para, repetitiveSet);

            iterativeCount += iterHits;
            repetitiveCount += repHits;

            if (repHits > 0) {
                const matchedWord = this.findFirstMatch(para, REPETITIVE_FREQUENCY_MARKERS);
                repetitiveEvents.push({
                    description: matchedWord || '重复叙述',
                    count: repHits,
                    position: this.clamp01(position)
                });
            }

            charOffset = safeStart + para.length;
        }

        let frequencyType: NarrativeFrequency;
        if (repetitiveCount > 0 && repetitiveCount >= iterativeCount) {
            frequencyType = 'repeating';
        } else if (iterativeCount > 0 && iterativeCount > repetitiveCount) {
            frequencyType = 'iterative';
        } else {
            frequencyType = 'singulative';
        }

        const description = `时序类型：${orderType}，时长主导：${dominantType}，频率：${frequencyType}`;

        return {
            order: {
                type: orderType,
                flashbacks,
                flashforwards,
                confidence: orderConfidence
            },
            duration: {
                distribution: durationDistribution,
                dominantType,
                description: `段落时长分布：场景 ${(durationDistribution.scene * 100).toFixed(1)}%，概述 ${(durationDistribution.summary * 100).toFixed(1)}%，停顿 ${(durationDistribution.pause * 100).toFixed(1)}%，省略 ${(durationDistribution.ellipsis * 100).toFixed(1)}%，拉伸 ${(durationDistribution.stretch * 100).toFixed(1)}%`
            },
            frequency: {
                type: frequencyType,
                repetitiveEvents: repetitiveEvents.slice(0, 20),
                description: `迭代标记：${iterativeCount}次，重复标记：${repetitiveCount}次`
            },
            description
        };
    }

    private matchStructureTemplates(
        text: string,
        totalLength: number,
        qcchSegments: QCCHSegment[]
    ): StructureTemplateResult {
        void qcchSegments;
        const allMatches: StructureTemplateMatch[] = [];

        for (const template of STRUCTURE_TEMPLATES) {
            const match = this.matchSingleTemplate(text, totalLength, template);
            allMatches.push(match);
        }

        allMatches.sort((a, b) => b.matchScore - a.matchScore);
        const bestMatch = allMatches[0];

        return {
            bestMatch,
            allMatches,
            description: `最佳匹配：${this.getTemplateLabel(bestMatch.template)}（${bestMatch.matchScore}分）`
        };
    }

    private matchSingleTemplate(
        text: string,
        totalLength: number,
        template: StructureTemplateDef
    ): StructureTemplateMatch {
        const matchedNodes: Array<{ nodeName: string; position: number; confidence: number; description: string }> = [];
        const missingNodes: string[] = [];
        let confidenceSum = 0;

        for (const node of template.nodes) {
            const startPos = Math.max(0, Math.floor((node.position - node.tolerance) * totalLength));
            const endPos = Math.min(totalLength, Math.floor((node.position + node.tolerance) * totalLength));
            const windowText = text.substring(startPos, endPos);
            const wordCount = countCjkWordsAndNumbers(windowText);

            const keywordSet = new Set(node.keywords);
            const hitCount = this.countWordOccurrences(windowText, keywordSet);
            const density = hitCount / Math.max(wordCount * 0.01, 1);
            const confidence = this.clamp01(density);

            if (confidence > 0.1) {
                matchedNodes.push({
                    nodeName: node.name,
                    position: node.position,
                    confidence,
                    description: `${node.name}（关键词命中：${hitCount}）`
                });
                confidenceSum += confidence;
            } else {
                missingNodes.push(node.name);
            }
        }

        const avgConfidence = matchedNodes.length > 0 ? confidenceSum / matchedNodes.length : 0;
        const totalNodes = template.nodes.length;
        const rawScore = 100 * matchedNodes.length / totalNodes * avgConfidence;
        const matchScore = Math.max(0, Math.min(100, Math.round(rawScore)));

        return {
            template: template.type,
            matchScore,
            matchedNodes,
            missingNodes,
            description: `${template.name}：${matchedNodes.length}/${totalNodes} 节点匹配`
        };
    }

    private getTemplateLabel(type: StructureTemplateType): string {
        const labels: Record<StructureTemplateType, string> = {
            three_act: '三幕式',
            hero_journey: '英雄之旅',
            kishotenketsu: '起承转合',
            save_the_cat: '救猫咪',
            webnovel_formula: '网文公式',
            custom: '自定义'
        };
        return labels[type];
    }

    private calculateDialogueDensity(text: string): number {
        let count = 0;
        for (const char of text) {
            if (DIALOGUE_CHARS.has(char)) count++;
        }
        return text.length > 0 ? count / text.length : 0;
    }

    /**
     * 找段落**开头**的时间标记（AR77 缺陷 191）。
     *
     * 只有出现在段首（前 {@link NARRATIVE_MARKER_LEAD_WINDOW} 字内）的标记
     * 才算叙事层的时间跳转；段中出现的「一如往昔」「当年你初露峥嵘」
     * 是比喻或对话提及，不构成闪回。
     *
     * @param para - 段落文本
     * @param wordSet - 标记词集合
     * @returns 命中的标记词；无则 null
     */
    private findLeadingMarker(para: string, wordSet: Set<string>): string | null {
        const head = para.slice(0, NARRATIVE_MARKER_LEAD_WINDOW);
        for (const word of wordSet) {
            if (head.includes(word)) return word;
        }
        return null;
    }

    private findFirstMatch(text: string, words: string[]): string | null {
        let firstMatch: string | null = null;
        let firstPos = text.length;
        for (const word of words) {
            const idx = text.indexOf(word);
            if (idx !== -1 && idx < firstPos) {
                firstPos = idx;
                firstMatch = word;
            }
        }
        return firstMatch;
    }



    private isEnglishLetter(char: string): boolean {
        const code = char.charCodeAt(0);
        return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
    }

    private isDigit(char: string): boolean {
        const code = char.charCodeAt(0);
        return code >= 48 && code <= 57;
    }

    private countWordOccurrences(text: string, wordSet: Set<string>): number {
        let count = 0;
        const lowerText = text.toLowerCase();

        for (const word of wordSet) {
            const lowerWord = word.toLowerCase();
            if (lowerWord.length === 1) {
                for (let i = 0; i < lowerText.length; i++) {
                    if (lowerText[i] === lowerWord) count++;
                }
            } else {
                let idx = 0;
                while ((idx = lowerText.indexOf(lowerWord, idx)) !== -1) {
                    count++;
                    idx += lowerWord.length;
                }
            }
        }

        return count;
    }

    private calculateEmotionIntensity(text: string, wordCount: number): number {
        const positiveWords = ['开心', '高兴', '兴奋', '激动', '成功', '胜利', '突破', '惊喜'];
        const negativeWords = ['难过', '悲伤', '愤怒', '害怕', '失败', '绝望', '痛苦', '紧张'];

        let positiveCount = 0;
        let negativeCount = 0;

        for (const word of positiveWords) {
            positiveCount += (text.match(new RegExp(word, 'g')) || []).length;
        }
        for (const word of negativeWords) {
            negativeCount += (text.match(new RegExp(word, 'g')) || []).length;
        }

        const rawIntensity = Math.abs(positiveCount - negativeCount);
        return Math.min(1, rawIntensity / Math.max(wordCount * 0.05, 1));
    }

    private calculateActionDensity(text: string, wordCount: number): number {
        const actionWords = ['冲', '打', '杀', '砍', '跳', '跑', '追', '逃', '攻', '击', '突破', '战斗'];

        let actionCount = 0;
        for (const word of actionWords) {
            actionCount += (text.match(new RegExp(word, 'g')) || []).length;
        }

        return Math.min(1, actionCount / Math.max(wordCount * 0.05, 1));
    }

    private buildFrontmatter(result: StructureAnalysisResult): string {
        const data = {
            qcchSegments: result.qcchSegments.map(s => ({
                type: s.type,
                startPosition: s.startPosition,
                endPosition: s.endPosition,
                chapterRange: s.chapterRange
            })),
            rhythmUnits: result.rhythmUnits.map(u => ({
                level: u.level,
                index: u.index,
                title: u.title,
                startPosition: u.startPosition,
                endPosition: u.endPosition,
                wordCount: u.wordCount
            })),
            threeLineStructure: {
                mainLine: {
                    description: result.threeLineStructure.mainLine.description,
                    keyNodes: result.threeLineStructure.mainLine.keyNodes
                },
                subLine: {
                    description: result.threeLineStructure.subLine.description,
                    keyNodes: result.threeLineStructure.subLine.keyNodes
                },
                romanceLine: {
                    description: result.threeLineStructure.romanceLine.description,
                    keyNodes: result.threeLineStructure.romanceLine.keyNodes
                }
            },
            structureType: result.structureType,
            stats: result.stats,
            narrativeTemporality: result.narrativeTemporality,
            templateMatch: result.templateMatch
        };
        return JSON.stringify(data, null, 2);
    }

    private buildMarkdownBody(result: StructureAnalysisResult, bookName: string): string {
        const lines: string[] = [];

        lines.push(`# ${bookName} - 结构拆解报告`);
        lines.push('');

        lines.push('## 基本信息');
        lines.push('');
        lines.push(`- 结构类型：**${result.structureType}**`);
        lines.push(`- 总字数：**${result.stats.totalWordCount.toLocaleString()}**`);
        lines.push(`- 卷数：**${result.stats.volumeCount}**`);
        lines.push(`- 章节数：**${result.stats.chapterCount}**`);
        lines.push(`- 平均章节字数：**${result.stats.avgChapterWordCount.toLocaleString()}**`);
        lines.push('');

        lines.push('## 起承转合结构');
        lines.push('');
        if (result.qcchSegments.length === 0) {
            lines.push('文本过短，无法划分起承转合');
        } else {
            lines.push('| 段落 | 起始位置 | 结束位置 | 章节范围 | 描述 |');
            lines.push('|------|----------|----------|----------|------|');
            for (const s of result.qcchSegments) {
                const chapterRange = s.chapterRange
                    ? `第${s.chapterRange[0] + 1}-${s.chapterRange[1] + 1}章`
                    : '-';
                lines.push(`| ${s.type} | ${(s.startPosition * 100).toFixed(0)}% | ${(s.endPosition * 100).toFixed(0)}% | ${chapterRange} | ${s.description} |`);
            }
        }
        lines.push('');

        lines.push('## 节奏单元（卷/章/节）');
        lines.push('');
        if (result.rhythmUnits.length === 0) {
            lines.push('未检测到明显的卷/章/节结构');
        } else {
            const volumes = result.rhythmUnits.filter(u => u.level === 'volume');
            const chapters = result.rhythmUnits.filter(u => u.level === 'chapter');
            const sections = result.rhythmUnits.filter(u => u.level === 'section');

            if (volumes.length > 0) {
                lines.push('### 卷列表');
                lines.push('');
                lines.push('| 序号 | 标题 | 起始位置 | 结束位置 | 字数 |');
                lines.push('|------|------|----------|----------|------|');
                for (const v of volumes) {
                    lines.push(`| ${v.index + 1} | ${v.title} | ${(v.startPosition * 100).toFixed(1)}% | ${(v.endPosition * 100).toFixed(1)}% | ${v.wordCount.toLocaleString()} |`);
                }
                lines.push('');
            }

            if (chapters.length > 0) {
                lines.push('### 章列表（前20章）');
                lines.push('');
                lines.push('| 序号 | 标题 | 起始位置 | 字数 |');
                lines.push('|------|------|----------|------|');
                const displayChapters = chapters.slice(0, 20);
                for (const c of displayChapters) {
                    lines.push(`| ${c.index + 1} | ${c.title} | ${(c.startPosition * 100).toFixed(1)}% | ${c.wordCount.toLocaleString()} |`);
                }
                if (chapters.length > 20) {
                    lines.push(`| ... | 共 ${chapters.length} 章 | ... | ... |`);
                }
                lines.push('');
            }

            if (sections.length > 0) {
                lines.push('### 节列表（前10节）');
                lines.push('');
                lines.push('| 序号 | 标题 | 起始位置 | 字数 |');
                lines.push('|------|------|----------|------|');
                const displaySections = sections.slice(0, 10);
                for (const s of displaySections) {
                    lines.push(`| ${s.index + 1} | ${s.title} | ${(s.startPosition * 100).toFixed(1)}% | ${s.wordCount.toLocaleString()} |`);
                }
                if (sections.length > 10) {
                    lines.push(`| ... | 共 ${sections.length} 节 | ... | ... |`);
                }
                lines.push('');
            }
        }

        lines.push('## 三线结构分析');
        lines.push('');

        lines.push('### 主线');
        lines.push('');
        lines.push(result.threeLineStructure.mainLine.description);
        lines.push('');
        if (result.threeLineStructure.mainLine.keyNodes.length > 0) {
            lines.push('| 位置 | 描述 |');
            lines.push('|------|------|');
            for (const n of result.threeLineStructure.mainLine.keyNodes) {
                lines.push(`| ${(n.position * 100).toFixed(1)}% | ${n.description} |`);
            }
        }
        lines.push('');

        lines.push('### 副线');
        lines.push('');
        lines.push(result.threeLineStructure.subLine.description);
        lines.push('');
        if (result.threeLineStructure.subLine.keyNodes.length > 0) {
            lines.push('| 位置 | 描述 |');
            lines.push('|------|------|');
            for (const n of result.threeLineStructure.subLine.keyNodes) {
                lines.push(`| ${(n.position * 100).toFixed(1)}% | ${n.description} |`);
            }
        }
        lines.push('');

        lines.push('### 感情线');
        lines.push('');
        lines.push(result.threeLineStructure.romanceLine.description);
        lines.push('');
        if (result.threeLineStructure.romanceLine.keyNodes.length > 0) {
            lines.push('| 位置 | 描述 |');
            lines.push('|------|------|');
            for (const n of result.threeLineStructure.romanceLine.keyNodes) {
                lines.push(`| ${(n.position * 100).toFixed(1)}% | ${n.description} |`);
            }
        }
        lines.push('');

        if (result.narrativeTemporality) {
            const nt = result.narrativeTemporality;
            lines.push('## 叙事时序分析（Genette 框架）');
            lines.push('');
            lines.push(nt.description);
            lines.push('');

            lines.push('### 时序（Order）');
            lines.push('');
            lines.push(`- 时序类型：**${nt.order.type}**`);
            lines.push(`- 置信度：${(nt.order.confidence * 100).toFixed(1)}%`);
            lines.push('');

            if (nt.order.flashbacks.length > 0) {
                lines.push('#### 倒叙（Flashbacks）');
                lines.push('');
                lines.push('| 位置 | 目标位置 | 描述 |');
                lines.push('|------|----------|------|');
                for (const fb of nt.order.flashbacks.slice(0, 10)) {
                    lines.push(`| ${(fb.position * 100).toFixed(1)}% | ${(fb.targetPosition * 100).toFixed(1)}% | ${fb.description} |`);
                }
                if (nt.order.flashbacks.length > 10) {
                    lines.push(`| ... | ... | 共 ${nt.order.flashbacks.length} 处倒叙 |`);
                }
                lines.push('');
            }

            if (nt.order.flashforwards.length > 0) {
                lines.push('#### 预叙（Flashforwards）');
                lines.push('');
                lines.push('| 位置 | 目标位置 | 描述 |');
                lines.push('|------|----------|------|');
                for (const ff of nt.order.flashforwards.slice(0, 10)) {
                    lines.push(`| ${(ff.position * 100).toFixed(1)}% | ${(ff.targetPosition * 100).toFixed(1)}% | ${ff.description} |`);
                }
                if (nt.order.flashforwards.length > 10) {
                    lines.push(`| ... | ... | 共 ${nt.order.flashforwards.length} 处预叙 |`);
                }
                lines.push('');
            }

            lines.push('### 时长（Duration）');
            lines.push('');
            lines.push(nt.duration.description);
            lines.push('');
            lines.push('| 时长类型 | 占比 |');
            lines.push('|----------|------|');
            const durationLabels: Record<NarrativeDuration, string> = {
                scene: '场景（Scene）',
                summary: '概述（Summary）',
                pause: '停顿（Pause）',
                ellipsis: '省略（Ellipsis）',
                stretch: '拉伸（Stretch）'
            };
            for (const key of Object.keys(nt.duration.distribution) as NarrativeDuration[]) {
                const ratio = nt.duration.distribution[key];
                const barLen = Math.round(ratio * 20);
                const bar = '█'.repeat(barLen) + '░'.repeat(Math.max(0, 20 - barLen));
                lines.push(`| ${durationLabels[key]} | ${bar} ${(ratio * 100).toFixed(1)}% |`);
            }
            lines.push(`| **主导类型** | **${durationLabels[nt.duration.dominantType]}** |`);
            lines.push('');

            lines.push('### 频率（Frequency）');
            lines.push('');
            lines.push(`- 频率类型：**${nt.frequency.type}**`);
            lines.push(nt.frequency.description);
            lines.push('');

            if (nt.frequency.repetitiveEvents.length > 0) {
                lines.push('#### 重复事件');
                lines.push('');
                lines.push('| 位置 | 描述 | 次数 |');
                lines.push('|------|------|------|');
                for (const re of nt.frequency.repetitiveEvents.slice(0, 10)) {
                    lines.push(`| ${(re.position * 100).toFixed(1)}% | ${re.description} | ${re.count} |`);
                }
                lines.push('');
            }
        }

        if (result.templateMatch) {
            const tm = result.templateMatch;
            lines.push('## 结构模板匹配');
            lines.push('');
            lines.push(tm.description);
            lines.push('');

            lines.push('### 所有模板评分对比');
            lines.push('');
            lines.push('| 模板 | 得分 | 匹配节点 | 缺失节点 | 描述 |');
            lines.push('|------|------|----------|----------|------|');
            for (const m of tm.allMatches) {
                const matched = m.matchedNodes.length;
                const total = matched + m.missingNodes.length;
                lines.push(`| ${this.getTemplateLabel(m.template)} | ${m.matchScore} | ${matched}/${total} | ${m.missingNodes.length} | ${m.description} |`);
            }
            lines.push('');

            lines.push('### 最佳匹配详情');
            lines.push('');
            lines.push(`- 模板：**${this.getTemplateLabel(tm.bestMatch.template)}**`);
            lines.push(`- 得分：**${tm.bestMatch.matchScore}**`);
            lines.push(`- 描述：${tm.bestMatch.description}`);
            lines.push('');

            if (tm.bestMatch.matchedNodes.length > 0) {
                lines.push('#### 匹配节点');
                lines.push('');
                lines.push('| 节点 | 位置 | 置信度 | 描述 |');
                lines.push('|------|------|--------|------|');
                for (const n of tm.bestMatch.matchedNodes) {
                    lines.push(`| ${n.nodeName} | ${(n.position * 100).toFixed(1)}% | ${(n.confidence * 100).toFixed(0)}% | ${n.description} |`);
                }
                lines.push('');
            }

            if (tm.bestMatch.missingNodes.length > 0) {
                lines.push('#### 缺失节点');
                lines.push('');
                for (const name of tm.bestMatch.missingNodes) {
                    lines.push(`- ${name}`);
                }
                lines.push('');
            }
        }

        return lines.join('\n');
    }

    private clamp01(v: number): number {
        return Math.max(0, Math.min(1, v));
    }

    private round2(n: number): number {
        return Math.round(n * 100) / 100;
    }
}


/**
 * 用 LLM 复核叙事顺序候选（AR77 缺陷 220）。
 *
 * ## 为什么需要
 *
 * `order.type` 完全由「段首 8 字内的标记词」计数决定，典型误判：
 * 「远处的山一如往昔」的比喻算闪回、「他想起要买菜」的日常念头算回忆、
 * 「最终他还是走了」的本章结局算预叙。这些结论会写进《结构拆解.md》。
 *
 * ## 为什么是独立导出函数
 *
 * 分段拆解时块级统计跑在 Worker 里（bundle 不含 LLMEnhancer），
 * `StructureDeconstructor.analyze()` 根本不会被调用 —— 复核若只写在
 * `analyze()` 内部会被静默跳过（同缺陷 167 的角色校验）。
 * 因此复核必须能在 combine 之后由调度层直接调用。
 *
 * ## 复核范围
 *
 * 只复核 `order`（闪回/预叙候选 → confirmed/rejected），
 * 不碰 `templateMatch`（英文枚举映射另议）与 `duration`/`frequency`。
 * rejected 的候选被剔除后按剩余数量重算 `order.type` 与 `confidence`。
 *
 * @param enhancer - LLM 增强器
 * @param result - 规则结果（位置须已是全文坐标）
 * @param text - 全文
 * @param maxCandidates - 单次送审上限（超出按位置均匀采样，未采样者保留规则判定）
 * @returns 复核后的结果；任何异常/空判定都返回原结果
 */
export async function reviewStructureOrderWithLLM(
    enhancer: LLMEnhancer,
    result: StructureAnalysisResult,
    text: string,
    maxCandidates = 40,
): Promise<StructureAnalysisResult> {
    const order = result.narrativeTemporality?.order;
    if (!order) return result;

    const flashbacks = order.flashbacks ?? [];
    const flashforwards = order.flashforwards ?? [];
    const total = flashbacks.length + flashforwards.length;
    if (total === 0) return result;

    const excerptAt = (position: number): string => {
        if (text.length === 0) return '';
        const offset = Math.max(0, Math.min(text.length - 1, Math.round(position * text.length)));
        const window = text.slice(offset, offset + 160);
        const lineEnd = window.indexOf('\n');
        return (lineEnd > 0 ? window.slice(0, lineEnd) : window).trim();
    };

    // 候选序号 → 原始位置（flashbacks 在前、flashforwards 在后）。
    const flat: Array<{ kind: 'analeptic' | 'proleptic'; index: number; position: number; matchedWord: string }> = [];
    flashbacks.forEach((fb, i) => flat.push({
        kind: 'analeptic',
        index: i,
        position: fb.position,
        matchedWord: fb.description.replace(/^倒叙：/, ''),
    }));
    flashforwards.forEach((ff, i) => flat.push({
        kind: 'proleptic',
        index: i,
        position: ff.position,
        matchedWord: ff.description.replace(/^预叙：/, ''),
    }));

    // 超出上限时按位置均匀采样：全书候选量可达上百，一次送审会让 prompt 爆炸，
    // 且弱模型在长清单上的判定质量会崩。未采样的候选保留规则判定（保守）。
    const picked = flat.length <= maxCandidates
        ? flat
        : Array.from({ length: maxCandidates }, (_, k) => flat[Math.floor((k * flat.length) / maxCandidates)]);

    const candidates = picked.map(c => ({
        position: c.position,
        kind: c.kind,
        excerpt: excerptAt(c.position),
        matchedWord: c.matchedWord,
    }));

    const verdicts = await enhancer.reviewStructureOrderWithLLM(candidates, text.slice(0, 6000));
    if (verdicts.size === 0) return result;

    const rejectedAnaleptic = new Set<number>();
    const rejectedProleptic = new Set<number>();
    for (const [pickedIndex, verdict] of verdicts) {
        if (verdict.verdict !== 'rejected') continue;
        const original = picked[pickedIndex];
        if (!original) continue;
        if (original.kind === 'analeptic') rejectedAnaleptic.add(original.index);
        else rejectedProleptic.add(original.index);
    }
    if (rejectedAnaleptic.size === 0 && rejectedProleptic.size === 0) return result;

    const nextFlashbacks = flashbacks.filter((_, i) => !rejectedAnaleptic.has(i));
    const nextFlashforwards = flashforwards.filter((_, i) => !rejectedProleptic.has(i));
    const aCount = nextFlashbacks.length;
    const pCount = nextFlashforwards.length;
    const nextType: NarrativeOrder = aCount > 0 && pCount > 0
        ? 'mixed'
        : aCount > 0
            ? 'analeptic'
            : pCount > 0
                ? 'proleptic'
                : 'chronological';

    // confidence 与 analyzeNarrativeTemporality 同口径：每 10 万字标记密度 / 3。
    const totalMarkers = aCount + pCount;
    const densityPer100k = text.length > 0 ? (totalMarkers / text.length) * 100_000 : 0;
    const nextConfidence = totalMarkers > 0 ? Math.min(1, densityPer100k / 3) : 0.5;

    const temporality = result.narrativeTemporality!;
    log.info(
        `[StructureDeconstructor] LLM 复核叙事顺序：送审 ${candidates.length}/${total} 项，`
        + `剔除倒叙 ${rejectedAnaleptic.size} 处、预叙 ${rejectedProleptic.size} 处，`
        + `order ${order.type} → ${nextType}`,
    );

    return {
        ...result,
        narrativeTemporality: {
            ...temporality,
            order: {
                type: nextType,
                flashbacks: nextFlashbacks,
                flashforwards: nextFlashforwards,
                confidence: nextConfidence,
            },
            description: `时序类型：${nextType}，时长主导：${temporality.duration.dominantType}，频率：${temporality.frequency.type}`,
        },
    };
}
