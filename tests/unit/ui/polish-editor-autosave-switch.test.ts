/**
 * polish-editor-autosave-switch.test.ts — 润色编辑器跨章自动保存竞态（AR20）
 *
 * 背景：PolishEditor 实例由工作台跨章节复用，自动保存的防抖 key 恒为 polish-save。
 * 旧实现切章时不同步落盘，导致：
 *   1) 旧章 500ms 窗口内的编辑被新章节的同键输入取消（静默丢稿）；
 *   2) 迟到的保存把旧章正文写进新章节共享的 stepResults（可能写错正文文件）、
 *      并对新章节误失效下游步骤。
 * 修复后：切章/重渲染/销毁前先 flush，迟到回调只落旧章的盘。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { PolishEditor } from '@/ui/polish-editor';
import { STEP_KEYS } from '@/shared/step-keys';
import { FakeEl, stubDocument } from './support/fake-dom';
import { readFileSync } from 'node:fs';

const PROJECT = '长篇小说/测试书';
const CHAP_A = `${PROJECT}/03-大纲与章节/步骤结果/第1卷/第1章`;
const CHAP_B = `${PROJECT}/03-大纲与章节/步骤结果/第2卷/第2章`;

/** 实体名/类型标签在编辑器里会走 i18n，测试只关心保存链路，实体名返回空表即可 */
function makeStepRunner(writeOk: boolean) {
    return {
        getEntityNames: vi.fn(async () => ({ chars: [], factions: [], locs: [], items: [] })),
        writeFixToBody: vi.fn(async (_text: string, _chapDir: string, _chapterName: string, _volume: string) => writeOk),
    };
}

/** 补上 stubDocument 缺的 createTextNode（正文片段构建会用到） */
function installDocument(): void {
    stubDocument();
    const doc = (globalThis as unknown as { document: Record<string, unknown> }).document;
    doc.createTextNode = (text: string) => {
        const node = new FakeEl('text');
        node.textContent = text;
        return node;
    };
}

/** 给编辑区打补丁：cloneNode 返回带正文的假克隆，模拟 contenteditable 的纯文本提取 */
function patchEditor(editor: FakeEl, text: string): void {
    (editor as unknown as Record<string, unknown>).cloneNode = () => ({
        querySelectorAll: () => [],
        innerText: text,
    });
}

/** 渲染润色编辑器并返回可编辑区 */
async function renderEditor(
    editor: PolishEditor,
    stepRunner: ReturnType<typeof makeStepRunner>,
    bodyText: string,
    stepResults: Record<string, string>,
    chapDir: string,
    chapterName: string,
    volume: string,
    onSaved?: () => void,
): Promise<FakeEl> {
    const area = new FakeEl('div');
    await editor.render(
        area as unknown as HTMLElement,
        stepResults,
        PROJECT,
        chapDir,
        chapterName,
        volume,
        onSaved,
    );
    const target = area.findAll('novel-writer-polish-editor')[0];
    expect(target).toBeTruthy();
    return target;
}

describe('PolishEditor 跨章自动保存', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        installDocument();
    });

    afterEach(() => {
        vi.useRealTimers();
        delete (globalThis as unknown as { document?: unknown }).document;
    });

    it('切到新章节时旧章待保存先落盘，不被同键防抖取消', async () => {
        const stepRunner = makeStepRunner(true);
        const editor = new PolishEditor(stepRunner as never, {} as never);
        const resultsA: Record<string, string> = { [STEP_KEYS.BODY_GENERATION]: 'A'.repeat(200) };
        const divA = await renderEditor(editor, stepRunner, resultsA[STEP_KEYS.BODY_GENERATION], resultsA, CHAP_A, "第1章", "第1卷");
        patchEditor(divA, 'A章编辑后的正文'.repeat(20));
        divA.dispatch('input');

        // 500ms 防抖窗口内切章（模拟用户快速翻下一章）
        await vi.advanceTimersByTimeAsync(100);
        const resultsB: Record<string, string> = { [STEP_KEYS.BODY_GENERATION]: 'B'.repeat(200) };
        const divB = await renderEditor(editor, stepRunner, resultsB[STEP_KEYS.BODY_GENERATION], resultsB, CHAP_B, "第2章", "第2卷");
        patchEditor(divB, 'B章编辑后的正文'.repeat(20));
        divB.dispatch('input');
        await vi.advanceTimersByTimeAsync(600);

        const writes = stepRunner.writeFixToBody.mock.calls as unknown as Array<[string, string]>;
        const chapters = writes.map(call => call[1]);
        // 旧实现：A 的待保存被 B 的同键调度取消 → 只看到 CHAP_B
        expect(chapters).toContain(CHAP_A);
        expect(chapters).toContain(CHAP_B);
        const textA = writes.find(call => call[1] === CHAP_A)?.[0] ?? '';
        expect(textA).toContain('A章编辑后的正文');
    });

    it('切章后迟到回调不污染新章节的 stepResults', async () => {
        const stepRunner = makeStepRunner(true);
        const editor = new PolishEditor(stepRunner as never, {} as never);
        // 工作台切章时不清空 stepResults 引用，而是就地删除键再写入新章状态（TabController 行为）
        const shared: Record<string, string> = { [STEP_KEYS.BODY_GENERATION]: 'A'.repeat(200) };
        const divA = await renderEditor(editor, stepRunner, shared[STEP_KEYS.BODY_GENERATION], shared, CHAP_A, "第1章", "第1卷");
        patchEditor(divA, '旧章正文'.repeat(30));
        divA.dispatch('input');

        // 切章：同一个对象就地清空并恢复 B 章正文
        for (const key of Object.keys(shared)) delete shared[key];
        shared[STEP_KEYS.BODY_GENERATION] = 'B'.repeat(200);
        await renderEditor(editor, stepRunner, shared[STEP_KEYS.BODY_GENERATION], shared, CHAP_B, "第2章", "第2卷");
        await vi.advanceTimersByTimeAsync(600);

        // 旧实现：迟到的回调把 A 章正文写进共享对象 → 新章步骤结果被污染（并可能写错正文）
        expect(shared[STEP_KEYS.BODY_GENERATION]).toBe('B'.repeat(200));
        expect(shared[STEP_KEYS.BODY_GENERATION]).not.toContain('旧章正文');
        expect(stepRunner.writeFixToBody).toHaveBeenCalledTimes(1);
        expect(stepRunner.writeFixToBody.mock.calls[0][1]).toBe(CHAP_A);
    });

    it('同章重渲染先落盘并更新步骤结果（不误判为切章）', async () => {
        const stepRunner = makeStepRunner(true);
        const editor = new PolishEditor(stepRunner as never, {} as never);
        const results: Record<string, string> = { [STEP_KEYS.BODY_GENERATION]: '原正文'.repeat(30) };
        const div = await renderEditor(editor, stepRunner, results[STEP_KEYS.BODY_GENERATION], results, CHAP_A, "第1章", "第1卷");
        patchEditor(div, '修改后的正文'.repeat(20));
        div.dispatch('input');
        await vi.advanceTimersByTimeAsync(100);

        // 同一章重渲染：待保存应在本章自己的 stepResults 上完成
        await renderEditor(editor, stepRunner, results[STEP_KEYS.BODY_GENERATION], results, CHAP_A, "第1章", "第1卷");
        expect(stepRunner.writeFixToBody).toHaveBeenCalledTimes(1);
        expect(results[STEP_KEYS.BODY_GENERATION]).toBe('修改后的正文'.repeat(20));
    });

    it('关闭编辑器（destroy）前等待待保存内容落盘', async () => {
        const stepRunner = makeStepRunner(true);
        const editor = new PolishEditor(stepRunner as never, {} as never);
        const results: Record<string, string> = { [STEP_KEYS.BODY_GENERATION]: '原正文'.repeat(30) };
        const div = await renderEditor(editor, stepRunner, results[STEP_KEYS.BODY_GENERATION], results, CHAP_A, "第1章", "第1卷");
        patchEditor(div, '关窗前最后一次修改'.repeat(20));
        div.dispatch('input');

        await editor.destroy();
        expect(stepRunner.writeFixToBody).toHaveBeenCalledTimes(1);
        expect(stepRunner.writeFixToBody.mock.calls[0][1]).toBe(CHAP_A);
    });

    it('写盘失败时回滚当前章节的内存稿', async () => {
        const stepRunner = makeStepRunner(false);
        const editor = new PolishEditor(stepRunner as never, {} as never);
        const original = '原正文'.repeat(30);
        const results: Record<string, string> = { [STEP_KEYS.BODY_GENERATION]: original };
        const div = await renderEditor(editor, stepRunner, original, results, CHAP_A, "第1章", "第1卷");
        patchEditor(div, '这次会写失败'.repeat(20));
        div.dispatch('input');
        await vi.advanceTimersByTimeAsync(600);

        expect(results[STEP_KEYS.BODY_GENERATION]).toBe(original);
    });

    it('没有待保存时不调写盘也不报错', async () => {
        const stepRunner = makeStepRunner(true);
        const editor = new PolishEditor(stepRunner as never, {} as never);
        await expect(editor.flushPendingAutoSave()).resolves.toBeUndefined();
        expect(stepRunner.writeFixToBody).not.toHaveBeenCalled();
    });
});

describe('跨章自动保存接线（防死接线）', () => {
    const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');

    it('TabController 在清空 stepResults 前先 flush 编辑器', () => {
        const src = read('../../../ui/full-writer/tab-controller.ts');
        const flushIdx = src.indexOf('await this.deps.flushPendingEdits?.();');
        const emptyIdx = src.indexOf('tabContent.empty();');
        expect(flushIdx).toBeGreaterThan(-1);
        expect(emptyIdx).toBeGreaterThan(-1);
        // 顺序错＝把待保存内容写进下一个章节
        expect(flushIdx).toBeLessThan(emptyIdx);
    });

    it('工作台切章/回项目/关闭前都接入了 flush 与 destroy', () => {
        const src = read('../../../ui/full-writer-view.ts');
        const flushDep = src.indexOf('flushPendingEdits: () => this.polishEditor.flushPendingAutoSave(),');
        expect(flushDep).toBeGreaterThan(-1);
        // handleFileChange 内 flush 必须早于 chapterStateManager.reset()
        const handlerIdx = src.indexOf('private async handleFileChange(');
        const flushInHandler = src.indexOf('await this.polishEditor.flushPendingAutoSave();', handlerIdx);
        const resetIdx = src.indexOf('this.chapterStateManager.reset();', handlerIdx);
        expect(flushInHandler).toBeGreaterThan(handlerIdx);
        expect(flushInHandler).toBeLessThan(resetIdx);
        const resetSel = src.indexOf('private async resetAndGoToSelector(');
        const flushInSelector = src.indexOf('await this.polishEditor.flushPendingAutoSave();', resetSel);
        const navReset = src.indexOf('this.state.resetNavState();', resetSel);
        expect(flushInSelector).toBeGreaterThan(resetSel);
        expect(flushInSelector).toBeLessThan(navReset);
        expect(src).toContain('await this.polishEditor.destroy();');
    });

    it('保存回调按章节目标判断，不误失效新章节下游', () => {
        const src = read('../../../ui/full-writer-view.ts');
        expect(src).toContain('if (this.project !== targetProject || this.chapDir !== targetChapDir) return;');
    });
});
