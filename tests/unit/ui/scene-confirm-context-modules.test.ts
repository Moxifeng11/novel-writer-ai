/**
 * scene-confirm-context-modules.test.ts — 逐场生成接入正文上下文模块（2026-12-04）
 *
 * ## 修复的真实缺陷
 *
 * `ui/scene-confirm-modal.ts` 是「逐场生成」入口，但它的 system prompt 只由
 * `engine/scene-body-generator.ts` 拼装格式/写作规则/注入层，**完全绕过**专注模式、
 * 写作视角、续写衔接模式、内容侧重、节奏——用户在设置页改这些选项，逐场生成不生效。
 *
 * 这与 2026-12-03 修的续写弹窗、12-04 修的短篇单元写作是同一类分裂。
 *
 * 本测试锁三件事：
 * 1. 行为：共享函数组装的片段真的含专注模式/视角/侧重/节奏，且组装失败降级为空串；
 * 2. 接线：向导把片段传给了 `createSceneBodyGenerator` 的 `callAI`（不是死变量）；
 * 3. 顺带收敛：卷号解析走 `shared/mode-content` 真源（D2 序号解析族，未走通道 34 → 33）。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildSceneConfirmContextModules } from '@/ui/scene-confirm-modal';

const read = (rel: string): string => readFileSync(resolve(process.cwd(), rel), 'utf8');

describe('逐场生成：上下文片段内容', () => {
    it('默认（focus + 第三人称有限）包含作者身份与视角片段', () => {
        const block = buildSceneConfirmContextModules({});
        expect(block).toContain('资深网络小说作者');
        expect(block).toContain('第三人称有限视角');
    });

    it('视角切换会改变片段（全知 vs 有限）', () => {
        const limited = buildSceneConfirmContextModules({ writingPerspective: 'thirdLimited' });
        const omniscient = buildSceneConfirmContextModules({ writingPerspective: 'omniscient' });
        expect(limited).not.toBe(omniscient);
        expect(omniscient).toContain('全知');
    });

    it('minimal 预设只留核心（不含衔接冲突自查）', () => {
        const minimal = buildSceneConfirmContextModules({ writeContextPreset: 'minimal' });
        expect(minimal).not.toContain('衔接冲突自查');
        expect(minimal).toContain('资深网络小说作者');
    });

    it('内容侧重选中时注入对应片段', () => {
        const block = buildSceneConfirmContextModules({ contentFocus: ['battle', 'suspense'] });
        expect(block).toContain('战斗场景侧重');
        expect(block).toContain('悬念铺设侧重');
    });

    it('节奏选中时注入对应片段', () => {
        expect(buildSceneConfirmContextModules({ writingPace: 'fast' })).toContain('短句为主');
        expect(buildSceneConfirmContextModules({ writingPace: 'slow' })).toContain('允许停留');
    });

    it('全未选时不注入侧重/节奏（避免默认干预）', () => {
        const block = buildSceneConfirmContextModules({});
        expect(block).not.toContain('内容侧重');
        expect(block).not.toContain('节奏：');
    });

    it('大纲摘要模式明确「不是逐字原文」', () => {
        const block = buildSceneConfirmContextModules({ continuationMode: 'outlineSummary' });
        expect(block).toContain('大纲摘要模式');
        expect(block).toContain('不要假装自己读过上一章原文');
    });

    it('正文本模式（默认）不注入衔接片段', () => {
        expect(buildSceneConfirmContextModules({ continuationMode: 'bodyText' })).not.toContain('续写衔接');
    });

    it('组装失败降级为空串，不抛错（不阻断写作）', () => {
        const exploding = new Proxy({}, {
            get() {
                throw new Error('settings unavailable');
            },
        }) as { writeContextPreset?: 'normal' | 'focus' | 'minimal' };
        expect(buildSceneConfirmContextModules(exploding)).toBe('');
    });
});

describe('逐场生成：接线（防死变量 / 死路径）', () => {
    it('向导用共享通道组装，而不是自己拼硬编码提示词', () => {
        const src = read('ui/scene-confirm-modal.ts');
        expect(src).toContain("from '@/shared/write-context-modules'");
        expect(src).toContain("from '@/shared/write-generation-options'");
        expect(src).toContain('buildContextPrompt');
        expect(src).toContain('buildGenerationOptionsPrompt');
    });

    it('组装结果被 callAI 消费（不是赋值后没人读的死变量）', () => {
        const src = read('ui/scene-confirm-modal.ts');
        const assignedAt = src.indexOf('const contextModules = buildSceneConfirmContextModules(');
        expect(assignedAt).toBeGreaterThan(-1);

        // callAI 的首参必须经过包装函数，否则 system prompt 里永远没有片段
        const callAIAt = src.indexOf('callAI: (sys, usr, m) =>');
        expect(callAIAt).toBeGreaterThan(assignedAt);
        const callAIBlock = src.slice(callAIAt, callAIAt + 400);
        expect(callAIBlock).toContain('withContextModules(sys)');

        // 包装函数真的读了 contextModules，并在空串时原样透传
        const wrapperAt = src.indexOf('const withContextModules =');
        expect(wrapperAt).toBeGreaterThan(assignedAt);
        const wrapperBlock = src.slice(wrapperAt, wrapperAt + 300);
        expect(wrapperBlock).toContain('contextModules ?');
        expect(wrapperBlock).toContain(': systemPrompt');
    });

    it('注入点在逐场生成主链路上（createSceneBodyGenerator 的 deps 里）', () => {
        const src = read('ui/scene-confirm-modal.ts');
        const start = src.indexOf('createSceneBodyGenerator({');
        expect(start).toBeGreaterThan(-1);
        const depsBlock = src.slice(start, start + 1200);
        expect(depsBlock).toContain('callAI:');
        expect(depsBlock).toContain('withContextModules(sys)');
    });

    it('组装失败有显式降级标记（silent-ok）', () => {
        const src = read('ui/scene-confirm-modal.ts');
        const helperAt = src.indexOf('export function buildSceneConfirmContextModules');
        expect(helperAt).toBeGreaterThan(-1);
        const helperBlock = src.slice(helperAt, helperAt + 1200);
        expect(helperBlock).toContain('silent-ok');
        expect(helperBlock).toContain("return '';");
    });
});

describe('逐场生成：卷号解析走唯一真源（D2 收敛）', () => {
    it('用 parseVolumeNumberFromText，而不是自写卷号正则', () => {
        const src = read('ui/scene-confirm-modal.ts');
        expect(src).toContain("from '@/shared/mode-content'");
        expect(src).toContain('parseVolumeNumberFromText');
        // 旧的 parseInt(...match(...)...) 自写解析必须消失，否则 D2 会重新长出来
        expect(src).not.toContain('match(/第(');
    });

    it('解析失败仍保留原兜底（默认第 1 卷），不改变旧行为', () => {
        const src = read('ui/scene-confirm-modal.ts');
        expect(src).toContain("parseVolumeNumberFromText(opts.volumeName || '') || 1");
    });
});
