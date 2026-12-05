/**
 * cover-picker-cancel.test.ts — 封面选择取消后的防重入解锁（AR64 缺陷 83）
 *
 * 缺陷：`openCoverPicker` 用隐藏 `<input type=file>` + `onchange`，用户取消文件对话框
 * 不会触发 change，`_coverPickerActive` 要等 60 秒兜底定时器才复位；期间再点封面
 * 被防重入直接忽略（无文件选择器、无提示），表现为「换封面点不动」。
 * 这里锁住修复后的契约：cancel 事件立即清理 input 并解锁，下一次点击可重新打开。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeEl, stubDocument } from './support/fake-dom';
import { CoverPickerController } from '@/ui/full-writer/cover-picker-controller';

beforeEach(() => {
    vi.useFakeTimers();
    stubDocument();
});

afterEach(() => {
    vi.useRealTimers();
});

describe('CoverPickerController 取消文件选择', () => {
    it('cancel 后立即解锁，下次点击可重新创建 input（防重入仍生效）', () => {
        const cover = new FakeEl('div') as unknown as HTMLElement;
        const controller = new CoverPickerController({} as never);

        controller.openCoverPicker('长篇小说/临时', cover);
        const first = (cover as unknown as FakeEl).querySelectorAll('input')[0];
        expect(first).toBeTruthy();

        first.dispatch('cancel', { type: 'cancel' });

        const active = (controller as unknown as { _coverPickerActive: boolean })._coverPickerActive;
        expect(active).toBe(false);

        controller.openCoverPicker('长篇小说/临时', cover);
        const inputs = (cover as unknown as FakeEl).querySelectorAll('input');
        expect(inputs).toHaveLength(1);
        expect(inputs[0]).not.toBe(first);

        // 新一次选择进行中：防重入仍然有效，重复点击不再创建 input
        controller.openCoverPicker('长篇小说/临时', cover);
        expect((cover as unknown as FakeEl).querySelectorAll('input')).toHaveLength(1);
    });
});
