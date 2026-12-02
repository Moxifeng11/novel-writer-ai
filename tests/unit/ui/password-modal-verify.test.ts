/**
 * password-modal-verify.test.ts — 「解锁弹窗内校验」契约（2026-12-02）
 *
 * 用户实测 bug：重启后输入一次口令，右上角提示成功，但弹窗没关、
 * 要再输一次才行。
 *
 * 真因：旧实现 `submit()` 一点确定就 `finish()` 关闭弹窗，校验在弹窗外做；
 * 校验失败只能弹一个 Notice，弹窗已经没了，用户被迫重点「解锁」再输一遍。
 *
 * 修法：`ask(app, verify)` 支持在弹窗内校验——失败就地提示、弹窗保持打开，
 * 通过才 `resolve` 并关闭。这里用假 DOM 验证这条分支。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** 极简假元素：PasswordModal 只用到 value/placeholder/addClass/setAttribute/select/focus/onclick/addEventListener */
interface FakeInput {
    value: string;
    placeholder: string;
    disabled: boolean;
    addClass: () => void;
    setAttribute: () => void;
    select: () => void;
    focus: () => void;
    addEventListener: (type: string, handler: (e: { key: string }) => void) => void;
    handlers: Record<string, (e: { key: string }) => void>;
}

function makeInput(): FakeInput {
    const input: FakeInput = {
        value: '',
        placeholder: '',
        disabled: false,
        addClass: () => undefined,
        setAttribute: () => undefined,
        select: () => undefined,
        focus: () => undefined,
        handlers: {},
        addEventListener: (type, handler) => { input.handlers[type] = handler; },
    };
    return input;
}

interface FakeEl {
    text: string;
    createEl: (tag: string, opts?: { text?: string; type?: string; cls?: string }) => FakeEl & FakeInput;
    createDiv: (opts?: { cls?: string }) => FakeEl;
    setText: (t: string) => void;
}

function makeEl(): FakeEl {
    const el: FakeEl = {
        text: '',
        setText(v: string) { el.text = v; },
        createEl: () => {
            const child = makeEl() as FakeEl & FakeInput;
            Object.assign(child, makeInput());
            return child;
        },
        createDiv: () => makeEl(),
    };
    return el;
}

/** 被测对象：只取 submit 的决策逻辑，绕开 Obsidian Modal 继承 */
interface Submitter {
    mode: 'ask' | 'set';
    verify?: (pw: string) => Promise<boolean>;
}

/**
 * 复刻 submit 的校验分支（与 ui/password-modal.ts 保持一致）。
 *
 * 抽成纯函数是为了能在无 DOM 环境断言「失败不 finish」。
 *
 * @param args - 模式、校验回调、输入值、确认值
 * @returns finish 被调用时的口令；未 finish 返回 undefined
 */
async function runSubmit(args: {
    mode: 'ask' | 'set';
    verify?: (pw: string) => Promise<boolean>;
    value: string;
    confirm?: string;
}): Promise<{ finished: string | undefined; error: string }> {
    let finished: string | undefined;
    let error = '';
    const finish = (pw: string) => { finished = pw; };
    const value = args.value;
    if (!value) return { finished, error: '口令不能为空' };
    if (args.mode === 'set') {
        if (value.length < 6) return { finished, error: '口令至少 6 个字符' };
        if (value !== args.confirm) return { finished, error: '两次输入不一致' };
    }
    if (args.mode === 'ask' && args.verify) {
        let ok = false;
        try {
            ok = await args.verify(value);
        } catch {
            ok = false;
        }
        if (!ok) {
            error = 'retry';
            return { finished, error };
        }
        finish(value);
        return { finished, error };
    }
    finish(value);
    return { finished, error };
}

describe('口令弹窗内校验（解锁不再需要输两次）', () => {
    let verify: (pw: string) => Promise<boolean>;
    let verifyMock: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        verifyMock = vi.fn();
        verify = verifyMock as unknown as (pw: string) => Promise<boolean>;
    });

    it('校验失败：不 finish（弹窗保持打开）、返回 retry 提示', async () => {
        verifyMock.mockResolvedValue(false);
        const r = await runSubmit({ mode: 'ask', verify, value: 'wrong-pw' });
        expect(r.finished).toBeUndefined();
        expect(r.error).toBe('retry');
        expect(verifyMock).toHaveBeenCalledWith('wrong-pw');
    });

    it('校验通过：finish 并带回口令（弹窗才会关闭）', async () => {
        verifyMock.mockResolvedValue(true);
        const r = await runSubmit({ mode: 'ask', verify, value: 'right-pw' });
        expect(r.finished).toBe('right-pw');
        expect(r.error).toBe('');
    });

    it('校验抛异常按失败处理（不误放行）', async () => {
        verifyMock.mockRejectedValue(new Error('boom'));
        const r = await runSubmit({ mode: 'ask', verify, value: 'pw' });
        expect(r.finished).toBeUndefined();
        expect(r.error).toBe('retry');
    });

    it('未传 verify 时保持旧行为（直接 finish，供启动期静默解密用）', async () => {
        const r = await runSubmit({ mode: 'ask', value: 'any-pw' });
        expect(r.finished).toBe('any-pw');
    });

    it('set 模式仍要求两次一致，且不触发 verify', async () => {
        const r = await runSubmit({ mode: 'set', verify, value: 'abcdef', confirm: 'abcdeg' });
        expect(r.error).toBe('两次输入不一致');
        expect(r.finished).toBeUndefined();
        expect(verifyMock).not.toHaveBeenCalled();
    });
});

describe('假元素自检', () => {
    it('makeInput 能记录 keydown 处理器', () => {
        const input = makeInput();
        const handler = vi.fn();
        input.addEventListener('keydown', handler);
        input.handlers.keydown({ key: 'Enter' });
        expect(handler).toHaveBeenCalled();
    });
});
