 /**
 * rhythm-analyzer.ts — 节奏分析器
 * 
 * 功能：分析正文节奏，检测拖沓/紧张区段
 * 对应优化方向：C2
 */
 
import { RhythmSegment, RhythmAnalysis } from '@/shared/co-writer-types';
import { createLogger } from '@/shared/logger';
import { t } from '@/i18n';


const log = createLogger('RhythmAnalyzer');

/**
 * 节奏分析器。
 */
export class RhythmAnalyzer {
     /**
      * 分析文本节奏
      * @param text - 文本内容
       * @returns RhythmAnalysis 实例
      */
     async analyze(text: string): Promise<RhythmAnalysis> {
         if (!text || text.length < 100) {
             return this.getEmptyAnalysis();
         }
         
         // 缺陷 118：旧实现只按「空行」分段（`\n{2,}`），但中文小说正文的实际格式是
         // **单换行 + 全角空格缩进**（`\u3000\u3000`），空行极少。实测第 1 章 5,191 字正文
         // 按空行只切出 2 段（12 字 + 5,178 字），而真实段落是 43 段：
         // 一段 5,178 字的"段落"算出的句长/密度/pace 全部失真，
         // 这就是「节奏分析与正文页差距很大」的根因。
         const paragraphs = this.splitParagraphs(text);
         const segments: RhythmSegment[] = [];
         
         let pos = 0;
         for (const para of paragraphs) {
             const trimmed = para.trim();
             if (trimmed.length < 10) continue;
             
             try {
                 const segment = this.analyzeParagraph(trimmed, pos);
                 segments.push(segment);
             } catch (e) {
                 log.warn('[RhythmAnalyzer] 段落分析失败:', e);
                 // 添加默认段落
                 segments.push(this.getDefaultSegment(trimmed, pos));
             }
             pos += trimmed.length + 2;
         }
         
         return {
             segments,
             overallPace: this.calculateOverallPace(segments),
             slowSegments: segments.filter(s => s.pace === 'slow' && s.density < 30),
             fastSegments: segments.filter(s => s.pace === 'fast' && s.tensionLevel > 80),
             suggestions: this.generateSuggestions(segments)
         };
     }
     
     /**
      * 分析单个段落
      */
     /**
      * 把正文切成"视觉段落"（缺陷 118）。
      *
      * 中文小说正文有三种常见写法，必须都支持，否则"段落"粒度失真、
      * 节奏指标（句长/密度/pace）全部算错：
      *   1. **单换行 + 全角缩进**（默认写作规则）：每行一段，以 `\u3000\u3000` 开头；
      *   2. **空行分隔**（Markdown 习惯）：`\n{2,}`；
      *   3. **两者混用**（模型输出常见）。
      *
      * 判据：先按空行切"块"；块内若有多行，再按换行切成行段。
      * 这样 43 段正文不会再被压成 2 段。
      *
      * @param text - 正文
      * @returns 段落数组（已去空、已 trim）
      * @example
      * ```ts
      * splitParagraphs('\u3000\u3000第一段\n\u3000\u3000第二段');  // ['第一段', '第二段']
      * ```
      */
     private splitParagraphs(text: string): string[] {
         const out: string[] = [];
         for (const block of String(text || '').split(/\n{2,}/)) {
             const lines = block.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
             for (const line of lines) {
                 // 行内可能还有多个句子，但仍作为一个视觉段落处理
                 if (line.length > 0) out.push(line);
             }
         }
         return out;
     }

     private analyzeParagraph(text: string, pos: number): RhythmSegment {
         // 基于规则快速分析
         const type = this.detectType(text);
         const wordCount = text.length;
         const sentenceCount = (text.match(/[。！？]/g) || []).length;
         const avgSentenceLen = wordCount / Math.max(sentenceCount, 1);
         
         // 判断节奏
         let pace: 'fast' | 'medium' | 'slow';
         if (avgSentenceLen > 50) pace = 'slow';
         else if (avgSentenceLen > 25) pace = 'medium';
         else pace = 'fast';
         
         // 计算信息密度（关键词密度）
         const density = this.calculateDensity(text);
         
         // 关键词规则估算紧张度（无 AI）
         const tensionLevel = this.estimateTension(text);
         
         // 检测问题
         const issues = this.detectIssues(text, type, pace, density);
         
         return {
             start: pos,
             end: pos + text.length,
             type,
             pace,
             density,
             tensionLevel,
             issues
         };
     }
     
     /**
      * 检测段落类型
      */
     private detectType(text: string): 'action' | 'dialogue' | 'description' | 'introspection' {
         const dialogueIndicators = /["「『"]|说[道道]/
         const actionIndicators = /[打杀冲跳跑闪躲挥劈]/
         const introspectionIndicators = /[心想觉得感到思考]/
         
         const dialogueMatches = (text.match(dialogueIndicators) || []).length;
         const actionMatches = (text.match(actionIndicators) || []).length;
         const introspectionMatches = (text.match(introspectionIndicators) || []).length;
         
         if (dialogueMatches > actionMatches && dialogueMatches > introspectionMatches) return 'dialogue';
         if (actionMatches > introspectionMatches) return 'action';
         if (introspectionMatches > 0) return 'introspection';
         return 'description';
     }
     
     /**
      * 计算信息密度
      */
     private calculateDensity(text: string): number {
         // 简单估算：名词和动词的比例
         const meaningfulChars = text.replace(/[的地得了着过吗呢吧啊，。！？、]/g, '');
         return Math.round((meaningfulChars.length / text.length) * 100);
     }
     
     /**
     * 估算紧张度
     *
     * 此前的 AI 精确估算分支依赖 `enableDetailedAnalysis`，而该开关没有任何 UI 写入方
     * （分支不可达）；且一旦接线就是「每个自然段一次 AI」。现统一走关键词规则。
     */
    private estimateTension(text: string): number {
        const tensionKeywords = /[危险死亡威胁紧张恐惧惊恐愤怒仇恨杀]/
        const matches = (text.match(tensionKeywords) || []).length;
        return Math.min(100, matches * 15 + 30);
    }
     
     /**
      * 检测问题
      */
     private detectIssues(text: string, type: string, pace: string, density: number): string[] {
         const issues: string[] = [];
         
         if (type === 'description' && text.length > 300) {
             issues.push(t('engineMsg.rhythm.issue.longDescription'));
         }
         if (pace === 'slow' && density < 30) {
             issues.push(t('engineMsg.rhythm.issue.slowDense'));
         }
         if (type === 'introspection' && text.length > 200) {
             issues.push(t('engineMsg.rhythm.issue.longMonologue'));
         }
         if (density > 85) {
             issues.push(t('engineMsg.rhythm.issue.highDensity'));
         }
         
         return issues;
     }
     
     /**
      * 默认段落
      */
     private getDefaultSegment(text: string, pos: number): RhythmSegment {
         return {
             start: pos,
             end: pos + text.length,
             type: 'description',
             pace: 'medium',
             density: 50,
             tensionLevel: 50,
             issues: []
         };
     }
     
     /**
      * 计算整体节奏
      */
     private calculateOverallPace(segments: RhythmSegment[]): string {
         if (segments.length === 0) return 'balanced';
         
         const paceCounts = { fast: 0, medium: 0, slow: 0 };
         for (const s of segments) {
             paceCounts[s.pace]++;
         }
         
         const total = segments.length;
         if (paceCounts.fast > total * 0.6) return 'fast';
         if (paceCounts.slow > total * 0.6) return 'slow';
         return 'balanced';
     }
     
     /**
      * 生成建议
      */
     private generateSuggestions(segments: RhythmSegment[]): string[] {
         const suggestions: string[] = [];
         
         const slowCount = segments.filter(s => s.pace === 'slow').length;
         const fastCount = segments.filter(s => s.pace === 'fast').length;
         const total = segments.length;
         
         if (slowCount > total * 0.5) {
             suggestions.push(t('engineMsg.rhythm.suggest.slowOverall'));
         }
         if (fastCount > total * 0.5) {
             suggestions.push(t('engineMsg.rhythm.suggest.fastOverall'));
         }
         if (segments.some(s => s.issues.length > 0)) {
             suggestions.push(t('engineMsg.rhythm.suggest.problems'));
         }
         
         // 检查连续同类型段落
         let sameTypeCount = 1;
         for (let i = 1; i < segments.length; i++) {
             if (segments[i].type === segments[i-1].type) {
                 sameTypeCount++;
             } else {
                 if (sameTypeCount >= 4) {
                     suggestions.push(t('engineMsg.rhythm.suggest.sameTypeRun', { count: sameTypeCount, type: this.typeToLabel(segments[i - 1].type) }));
                 }
                 sameTypeCount = 1;
             }
         }
         
         return suggestions;
     }
     
     private typeToLabel(type: string): string {
         const labels: Record<string, string> = {
             action: t('engineMsg.rhythm.type.action'),
             dialogue: t('engineMsg.rhythm.type.dialogue'),
             description: t('engineMsg.rhythm.type.description'),
             introspection: t('engineMsg.rhythm.type.introspection'),
         };
         return labels[type] || type;
     }
     
     /**
      * 空分析结果
      */
     private getEmptyAnalysis(): RhythmAnalysis {
         return {
             segments: [],
             overallPace: 'balanced',
             slowSegments: [],
             fastSegments: [],
             suggestions: []
         };
     }
 }
