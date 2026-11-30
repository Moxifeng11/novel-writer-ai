/**
 * scene-outline-gates.test.ts — 逐场部分写入 / 大纲树字段保留 / 下游失效护栏
 *
 * 对应 2026-11-30 第 151 轮 A 批：
 * - 逐场失败后仍可写，但必须先显式确认；A1 只接受 completedAll 的结果；
 * - 大纲树保存场景卡时保留未识别的 9 个字段，并通知工作台失效正文及下游。
 *
 * 这些是跨文件契约，用源码不变量锁住；交互级断言由 E2E 覆盖。
 */
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { SceneConfirmModal } from '../../../ui/scene-confirm-modal';
import { ChapterOutlineTreeModal } from '../../../ui/chapter-outline-tree-modal';
import { hasMessage, translate } from '../../../i18n';
import { stubDocument } from './support/fake-dom';

const read = (rel: string): string => fs.readFileSync(
    path.resolve(__dirname, '../../../', rel),
    'utf8',
);

describe('逐场确认生成 · 部分写入必须显式确认', () => {
    const SRC = read('ui/scene-confirm-modal.ts');

    it('SceneConfirmModal 可导入（view-tests 门禁）', () => {
        expect(SceneConfirmModal).toBeTruthy();
    });

    it('失败/停止后写正文前调用 OperationConfirmModal', () => {
        expect(SRC).toContain('const incomplete = !result.completedAll');
        expect(SRC).toContain('partialWriteTitle');
        const incompleteIdx = SRC.indexOf('if (incomplete)');
        const confirmIdx = SRC.indexOf('OperationConfirmModal.confirm', incompleteIdx);
        const writeIdx = SRC.indexOf('this.hooks.writeBody!(mergedBody)', incompleteIdx);
        expect(incompleteIdx).toBeGreaterThan(-1);
        expect(confirmIdx).toBeGreaterThan(incompleteIdx);
        expect(writeIdx).toBeGreaterThan(confirmIdx);
    });

    it('A1 逐场循环只接受 completeAll 结果，部分结果回退整章', () => {
        const runner = read('engine/step-runner.ts');
        expect(runner).toContain('outcome.completedAll && outcome.body');
        expect(runner).toContain('A1 逐场生成未完成，回退整章单次');
    });

    it('中英文案齐全', () => {
        const keys = [
            'sceneConfirm.partialWrite',
            'sceneConfirm.partialWriteTitle',
            'sceneConfirm.partialWriteDesc',
            'sceneConfirm.partialWriteWarning',
            'sceneConfirm.partialWriteConfirm',
        ];
        for (const key of keys) {
            expect(hasMessage(key), key).toBe(true);
            expect(translate('zh-CN', key, { done: '2' }), key).not.toBe(key);
            const en = translate('en-US', key, { done: '2' });
            expect(en, key).not.toBe(key);
            expect(/[\u4e00-\u9fff]/.test(en), key).toBe(false);
        }
    });
});

describe('章节大纲树 · 场景卡字段保留与下游失效', () => {
    const SRC = read('ui/chapter-outline-tree-modal.ts');

    beforeEach(() => {
        stubDocument();
    });
    afterEach(() => {
        delete (globalThis as unknown as { document?: unknown }).document;
    });

    it('ChapterOutlineTreeModal 可导入（view-tests 门禁）', () => {
        expect(ChapterOutlineTreeModal).toBeTruthy();
    });

    it('解析时保留未识别字段，重建时原样写回', () => {
        expect(SRC).toContain('extraFields');
        expect(SRC).toContain('currentScene.extraFields!.push(line)');
        expect(SRC).toContain('for (const extra of scene.extraFields || [])');
    });

    it('场景卡 round-trip：pov/location/characters 等字段不丢失', () => {
        const modal = new ChapterOutlineTreeModal({} as never, {} as never, '长篇小说/书甲');
        const parse = (modal as unknown as { parseSceneContent(content: string): Array<Record<string, unknown>> })
            .parseSceneContent.bind(modal);
        const build = (modal as unknown as { buildSceneContent(scenes: unknown[]): string })
            .buildSceneContent.bind(modal);

        const original = [
            '## 场景1：雨夜码头',
            'objective: 林深拿到钥匙',
            'emotion_arc: 警惕→震惊',
            'conflict: 巡夜人靠近',
            'sensory_hook: 铁锈味',
            'body_reaction: 指节发白',
            'subtext: 他在隐瞒身份',
            'key_scene: ⭐ 名场面 — 钥匙发光',
            'dialogue_function: 试探',
            'pov: 林深',
            'location: 废弃码头',
            'characters: 林深、苏晚',
            'entry_state: 负伤',
            'turn: 巡夜人突然回头',
            'exit_state: 躲进集装箱',
            'cliffhanger: 集装箱里有呼吸声',
        ].join('\n');

        const scenes = parse(original);
        expect(scenes).toHaveLength(1);
        const extra = (scenes[0] as { extraFields: string[] }).extraFields;
        for (const field of ['pov: 林深', 'location: 废弃码头', 'characters: 林深、苏晚', 'entry_state: 负伤', 'turn: 巡夜人突然回头', 'exit_state: 躲进集装箱']) {
            expect(extra, field).toContain(field);
        }

        const rebuilt = build(scenes);
        for (const field of ['pov: 林深', 'location: 废弃码头', 'characters: 林深、苏晚', 'entry_state: 负伤', 'turn: 巡夜人突然回头', 'exit_state: 躲进集装箱', 'cliffhanger: 集装箱里有呼吸声']) {
            expect(rebuilt, field).toContain(field);
        }
        // 已知字段不能被重复写两遍
        expect(rebuilt.match(/objective:/g)).toHaveLength(1);
    });

    it('保存场景卡后触发 outline-changed（携带项目与章节）', () => {
        expect(SRC).toContain("'novel-writer:outline-changed'");
        expect(SRC).toContain('project: this.project');
        expect(SRC).toContain('chapters: changedChapters');
    });

    it('工作台监听 outline-changed 并失效 sceneExpand + 正文下游', () => {
        const view = read('ui/full-writer-view.ts');
        expect(view).toContain("'novel-writer:outline-changed'");
        expect(view).toContain('STEP_KEYS.SCENE_EXPAND, ...BODY_CHANGE_INVALIDATED_STEPS');
    });
});
