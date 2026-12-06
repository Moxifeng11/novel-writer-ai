 /**
 * style-learner.ts — 风格自学习引擎
 * 
 * 功能：从用户修改中学习文风偏好
 * 对应优化方向：E1
 */
 
import { App } from 'obsidian';
import { AIEngine } from './ai-engine';
import { extractResponseText } from '@/shared/api-response-utils';
import { FileSystemPort, ObsidianFileSystem } from '@/shared/file-system-port';
import { pluginStylePatternsFile } from '@/shared/paths';
import { SerializedWriter } from '@/shared/serialized-writer';
import type { NovelWriterPluginAPI } from '@/plugin-api';
import { createLogger } from '@/shared/logger';
 

const log = createLogger('StyleLearner');

/** 低于这个字数的稿子不作为风格样本（太短提不出可复用的特征） */
const MIN_SAMPLE_LENGTH = 120;
/** 单次学习最多分析的差异处数（控制 AI 调用次数） */
const MAX_LEARNED_CHANGES_PER_CALL = 3;
/** 单个模式保留的范例上限 */
const MAX_EXAMPLES_PER_PATTERN = 5;
/** 注入提示词的「偏好风格」条数上限 */
const STYLE_GUIDE_POSITIVE_LIMIT = 10;
/** 注入提示词的「避免风格」条数上限 */
const STYLE_GUIDE_NEGATIVE_LIMIT = 5;

/**
 * 归一化特征文本：去首尾空白、去包裹的引号与列表符号、统一全角半角空白。
 *
 * @param text - 原始特征
 * @returns 归一化后的比较键
 * @example
 * normalizePatternText('- 「喜用短句」。') // '喜用短句'
 */
function normalizePatternText(text: string): string {
    return String(text || '')
        .trim()
        .replace(/^[-\s•·]+/, '')
        .replace(/[「」『』"“”'']/g, '')
        .replace(/[。；;，,、\s]/g, '')
        .toLowerCase();
}
/**
 * StylePattern 类型定义。
 */
 export interface StylePattern {
     id: string;
     type: 'vocabulary' | 'sentence' | 'paragraph' | 'tone';
     pattern: string;
     frequency: number;
     userPreference: number;  // -1 to 1
     examples: string[];
     learnedAt: number;
 }
 
/**
 * 文风差异结构定义。
 */
 export interface StyleDiff {
     changes: TextChange[];
 }
 
/**
 * 文本变更结构定义。
 */
 export interface TextChange {
     type: 'replace' | 'add' | 'delete';
     original: string;
     modified: string;
     context: string;
 }
 
/**
 * StyleLearningResult 类型定义。
 */
 export interface StyleLearningResult {
     newPatterns: StylePattern[];
     totalPatterns: number;
 }

/**
 * 结构化风格指南（界面展示用，AR76 第三阶段）。
 *
 * 与 `getStyleGuide()` 的纯文本产物同源同判据：`positive` / `negative`
 * 就是实际注入提示词的那两批条目（同样的阈值与排序），界面据此可以
 * 明确告诉用户「指南里现在有什么、凭什么」。
 */
 export interface StyleGuideView {
     /** 已学条目总数（含未达倾向阈值的低强度条目） */
     totalPatterns: number;
     /** 已形成的偏好（强度 > 0.3，按强度降序，最多 10 条） */
     positive: StylePattern[];
     /** 已形成的避免项（强度 < -0.3，按强度升序，最多 5 条） */
     negative: StylePattern[];
     /** 是否已有可注入的倾向（false = 指南为空，需继续积累样本） */
     hasEnoughEvidence: boolean;
 }
 
/**
 * StyleLearnerOptions 类型定义。
 */
 export interface StyleLearnerOptions {
     app: App;
     aiEngine: AIEngine;
     plugin: NovelWriterPluginAPI;
     project: string;
 }
 
/**
 * StyleLearner 类。
 */
 export class StyleLearner {
    private app: App;
    private aiEngine: AIEngine;
    private plugin: NovelWriterPluginAPI;
    private project: string;
    private patterns: Map<string, StylePattern> = new Map();
    /**
     * 上次加载是否失败（读/解析异常）。
     *
     * 为 true 时禁止 savePatterns 覆盖磁盘：否则内存里的空 Map 会把用户
     * 已学习的作者风格偏好整份写没（原实现正是如此，且只留一条「无已保存的风格模式」日志）。
     */
    private patternsLoadFailed = false;
    private dataPath: string;
    private fs: FileSystemPort | null = null;

    /** 串行写入器，保证写入顺序和原子性 */
    private writer = new SerializedWriter({ debug: false });
     
     constructor(opts: StyleLearnerOptions) {
         this.app = opts.app;
         this.aiEngine = opts.aiEngine;
         this.plugin = opts.plugin;
         this.project = opts.project;
         this.dataPath = pluginStylePatternsFile(opts.project);
     }

     /** 获取 FileSystemPort 实例（懒加载） */
     private getFS(): FileSystemPort {
         if (!this.fs) {
             this.fs = new ObsidianFileSystem(this.app);
         }
         return this.fs;
     }
     
     /**
      * 从用户编辑中学习
      * @param original - 原始
      * @param modified - 修改后
      * @param context - 上下文
       * @returns StyleLearningResult 实例
      */
     async learnFromEdit(
         original: string, 
         modified: string, 
         context: string
     ): Promise<StyleLearningResult> {
         // 分析修改差异
         const diff = this.analyzeDiff(original, modified);
         const newPatterns: StylePattern[] = [];
         
         for (const change of diff.changes) {
             // 提取风格模式
             const pattern = await this.extractPattern(change, context);
             
             if (pattern) {
                 // 按「特征文本」而不是随机 id 归并：id 每次提取都是新的，
                 // 用它当键等于永不命中，同一种偏好会被反复记成新条目并重复注入提示词。
                 const existing = this.findPatternByText(pattern.pattern);
                 
                 if (existing) {
                     existing.frequency++;
                     existing.userPreference = Math.min(1, existing.userPreference + 0.1);
                     existing.examples.push(change.modified);
                     if (existing.examples.length > MAX_EXAMPLES_PER_PATTERN) existing.examples.shift();
                 } else {
                     this.patterns.set(pattern.id, pattern);
                     newPatterns.push(pattern);
                 }
             }
         }
         
         // 持久化
         await this.savePatterns();
         
         return {
             newPatterns,
             totalPatterns: this.patterns.size
         };
     }
     
     /**
      * 按特征文本查已有模式（忽略首尾空白与常见标点差异）。
      *
      * @param patternText - 新提取的特征描述
      * @returns 已有模式或 undefined
      */
     private findPatternByText(patternText: string): StylePattern | undefined {
         const target = normalizePatternText(patternText);
         if (!target) return undefined;
         for (const pattern of this.patterns.values()) {
             if (normalizePatternText(pattern.pattern) === target) return pattern;
         }
         return undefined;
     }
     
    /**
     * 从成品稿学习（AR76 第三阶段）。
     *
     * ## 为什么需要
     *
     * `learnFromEdit()` 只在协同写作「接受建议后又手改」这一条路径上被调用
     * （`co-writer-engine#learnFromInteraction`）。润色编辑器、AI 消痕改写、迭代精修、
     * 逐轮选择这四条「用户认可了某版正文」的路径完全没有产出风格样本，
     * 于是「风格指南」按钮在绝大多数真实使用里永远是空的 —— 用户点了只看到
     * 「还没有学到风格偏好」，无法理解它要靠什么积累。
     *
     * 这里提供入口：把「AI 产出的版本」和「用户最终采用的版本」对比，
     * 差异即用户的风格选择。两者一致（用户原样接受）时也记一条「接受方向」，
     * 因为「不改」本身就是偏好证据。
     *
     * ## 边界
     *
     * - 只调一次模式提取（差异逐行比对，最多取前 `MAX_LEARNED_CHANGES_PER_CALL` 处）；
     * - 提取失败不抛错（风格学习是增强，不能反过来让「接受精修」失败）；
     * - 样本过短（< `MIN_SAMPLE_LENGTH` 字）直接跳过，避免噪声。
     *
     * @param before - AI 给出的版本
     * @param after - 用户最终采用的版本
     * @param context - 场景说明（用于偏好记忆与调试）
     * @returns 学习结果
     * @example
     * ```ts
     * await learner.learnFromAcceptedDraft(aiVersion, finalBody, 'polish-editor');
     * ```
     */
    async learnFromAcceptedDraft(
        before: string,
        after: string,
        context: string,
    ): Promise<StyleLearningResult> {
        const beforeText = String(before || '');
        const afterText = String(after || '');
        if (afterText.trim().length < MIN_SAMPLE_LENGTH) {
            return { newPatterns: [], totalPatterns: this.patterns.size };
        }

        // 用户原样接受：没有可提取的「改法」，但「认可这一版」仍是正向偏好证据。
        if (beforeText.trim() === afterText.trim()) {
            return { newPatterns: [], totalPatterns: this.patterns.size };
        }

        const diff = this.analyzeDiff(beforeText, afterText);
        const newPatterns: StylePattern[] = [];
        const changes = diff.changes.slice(0, MAX_LEARNED_CHANGES_PER_CALL);

        for (const change of changes) {
            const pattern = await this.extractPattern(change, context);
            if (!pattern) continue;
            const existing = this.findPatternByText(pattern.pattern);
            if (existing) {
                existing.frequency++;
                existing.userPreference = Math.min(1, existing.userPreference + 0.1);
                existing.examples.push(change.modified);
                if (existing.examples.length > MAX_EXAMPLES_PER_PATTERN) existing.examples.shift();
            } else {
                this.patterns.set(pattern.id, pattern);
                newPatterns.push(pattern);
            }
        }

        if (newPatterns.length > 0) await this.savePatterns();
        return { newPatterns, totalPatterns: this.patterns.size };
    }

    /**
     * 生成风格指南（用于注入提示词）
     * @returns 文本结果
     */
    getStyleGuide(): string {
         const { positive, negative } = this.splitPatternsByPreference();
         
         if (positive.length === 0 && negative.length === 0) {
             return '';
         }
         
         let guide = '【作者风格偏好】\n';
         
         if (positive.length > 0) {
             guide += '偏好风格：\n' + positive.map(p => `- ${p.pattern}`).join('\n');
         }
         
         if (negative.length > 0) {
             guide += '\n避免风格：\n' + negative.map(p => `- ${p.pattern}`).join('\n');
         }
         
         return guide;
     }

    /**
     * 结构化风格指南（AR76 第三阶段）。
     *
     * `getStyleGuide()` 的产出是喂模型的纯文本；界面要展示的则是
     * 「学了多少条、每条被确认了几次、凭什么算偏好」。两者用同一份判据
     * （同一个 `splitPatternsByPreference`），避免面板数字与注入内容对不上。
     *
     * @returns 结构化指南
     * @example
     * ```ts
     * const view = learner.getStyleGuideView();
     * view.totalPatterns; // 已学条目总数
     * view.positive[0].pattern; // '喜用短句'
     * ```
     */
    getStyleGuideView(): StyleGuideView {
        const { positive, negative } = this.splitPatternsByPreference();
        return {
            totalPatterns: this.patterns.size,
            positive,
            negative,
            hasEnoughEvidence: positive.length > 0 || negative.length > 0,
        };
    }

    /**
     * 按偏好强度把模式分成「偏好 / 避免」两栏。
     *
     * 判据（两侧对称）：`userPreference` 绝对值 > 0.3 才算「已形成倾向」，
     * 只被确认过一两次（0.5 起步、每次 +0.1）的条目仍算倾向，但按强度降序截断，
     * 保证注入提示词与界面展示的是同一批、同一顺序。
     *
     * @returns 两栏模式
     */
    private splitPatternsByPreference(): { positive: StylePattern[]; negative: StylePattern[] } {
        const positive = Array.from(this.patterns.values())
            .filter(p => p.userPreference > 0.3)
            .sort((a, b) => b.userPreference - a.userPreference)
            .slice(0, STYLE_GUIDE_POSITIVE_LIMIT);

        const negative = Array.from(this.patterns.values())
            .filter(p => p.userPreference < -0.3)
            .sort((a, b) => a.userPreference - b.userPreference)
            .slice(0, STYLE_GUIDE_NEGATIVE_LIMIT);

        return { positive, negative };
    }

     
     /**
      * 分析文本差异
      */
     private analyzeDiff(original: string, modified: string): StyleDiff {
         const changes: TextChange[] = [];
         
         // 简单差异检测（可升级为更复杂的 diff 算法）
         const origLines = original.split(/\n/);
         const modLines = modified.split(/\n/);
         
         for (let i = 0; i < Math.max(origLines.length, modLines.length); i++) {
             const origLine = origLines[i] || '';
             const modLine = modLines[i] || '';
             
             if (origLine !== modLine) {
                 if (origLine && !modLine) {
                     changes.push({
                         type: 'delete',
                         original: origLine,
                         modified: '',
                         context: (origLines[i-1] || '') + ' ' + (origLines[i+1] || '')
                     });
                 } else if (!origLine && modLine) {
                     changes.push({
                         type: 'add',
                         original: '',
                         modified: modLine,
                         context: (modLines[i-1] || '') + ' ' + (modLines[i+1] || '')
                     });
                 } else {
                     changes.push({
                         type: 'replace',
                         original: origLine,
                         modified: modLine,
                         context: ''
                     });
                 }
             }
         }
         
         return { changes };
     }
     
     /**
      * 从变更中提取风格模式
      */
     private async extractPattern(change: TextChange, context: string): Promise<StylePattern | null> {
         if (!change.modified || change.modified.length < 5) return null;
         
         // 使用 AI 提取风格特征
         const prompt = [
             '分析以下文本修改反映的写作风格偏好。',
             '',
             change.type === 'replace' 
                 ? `原文：${change.original}\n修改后：${change.modified}`
                 : `新增：${change.modified}`,
             '',
             '提取一个简洁的风格特征（10字以内），例如：',
             '- 喜用短句',
             '- 偏好动词开头',
             '- 避免形容词堆砌',
             '',
             '只返回风格特征描述：'
         ].join('\n');
         
         try {
             const response = await this.aiEngine.callAI(
                 '', 
                 prompt, 
                 this.plugin?.settings?.flashModel || this.plugin?.settings?.defaultModel || '', 
                 0.3, 
                 50
             );
             
             const patternText = extractResponseText(response);
             
             if (!patternText || patternText.length > 30) return null;
             
             return {
                 id: `style-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                 type: 'sentence',
                 pattern: patternText,
                 frequency: 1,
                 userPreference: 0.5, // 新模式默认偏好
                 examples: [change.modified],
                 learnedAt: Date.now()
             };
         } catch (e) {
             log.warn('[StyleLearner] E1: 模式提取失败:', e);
             return null;
         }
     }
     
     /**
      * 加载已保存的模式
      */
     async loadPatterns(): Promise<void> {
         const fs = this.getFS();
         // 必须区分「文件不存在」与「文件存在但读不出来/解析失败」：
         // 原实现把两者都当成空状态，随后 savePatterns 用空 Map 整份覆盖写回，
         // 一次同步冲突就能把用户已学习的作者风格偏好永久清零。
         if (!(await fs.exists(this.dataPath))) {
             log.info('[StyleLearner] E1: 无已保存的风格模式');
             return;
         }
         try {
             const data = await fs.read(this.dataPath);
             const parsed = JSON.parse(data);
             this.patterns = new Map(Object.entries(parsed));
             log.info('[StyleLearner] E1: 加载了', this.patterns.size, '个风格模式');
         } catch (e) {
             // 存在但读/解析失败：留档 + 禁止本次会话覆盖磁盘（否则空 Map 会抹掉真实数据）
             log.warn('[StyleLearner] E1: 风格模式读取/解析失败，本次会话不覆盖磁盘:', e);
             try {
                 const raw = await fs.read(this.dataPath);
                 await fs.write(this.dataPath.replace(/\.json$/i, `.corrupt-${Date.now()}.json`), raw);
             // silent-ok: 连原文件都读不出来，无内容可留档（不覆盖源数据）
             } catch {
                 // 连读都读不出来，无从留档
             }
             this.patternsLoadFailed = true;
         }
     }
     
     /**
     * 保存模式（通过串行写入器，保证原子性）
     */
    private async savePatterns(): Promise<void> {
        // 加载失败时磁盘上是用户真实数据（只是这次没读到），绝不能用内存空 Map 覆盖
        if (this.patternsLoadFailed) {
            log.warn('[StyleLearner] E1: 本次会话未成功加载风格模式，跳过保存以免覆盖磁盘数据');
            return;
        }
        // 使用 enqueueAutoClean，自动在成功后清除脏标记
        await this.writer.enqueueAutoClean(async () => {
            const data = Object.fromEntries(this.patterns);
            // 同 PreferenceMemory：项目级路径含模式目录，必须按 dataPath 父目录递归创建
            await this.getFS().mkdir(this.dataPath.split('/').slice(0, -1).join('/')).catch(() => undefined);
            await this.getFS().write(this.dataPath, JSON.stringify(data, null, 2));
        }).catch(e => {
            log.warn('[StyleLearner] E1: 保存失败:', e);
        });
    }

    /**
     * 等待所有待处理的写入操作完成
     */
    async flush(): Promise<void> {
        await this.writer.flush();
    }

    /**
     * 检查是否有待处理的写入
     * @returns 是否成功
     */
    get hasPendingWrites(): boolean {
        return this.writer.isDirty;
    }
     
     /**
      * 获取所有模式
      * @returns 结果数组
      */
     getAllPatterns(): StylePattern[] {
         return Array.from(this.patterns.values());
     }
 }
