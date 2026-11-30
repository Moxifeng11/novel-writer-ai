/**
 * operation-confirm-reset.test.ts — 「恢复所有不再提示」清单
 *
 * 统一重置必须覆盖所有已登记的 rememberKey；新增 key 未登记会在这里暴露。
 */
import { describe, expect, it, vi } from 'vitest';
import { OperationConfirmModal } from '@/ui/components/progress/operation-confirm-modal';
import {
    OPERATION_CONFIRM_REMEMBER_KEYS,
    STORAGE_KEY_PREFIXES,
} from '@/shared/storage-keys';

describe('OperationConfirmModal.resetAllRemember', () => {
    it('逐个清理已登记的 rememberKey', () => {
        const saveLocalStorage = vi.fn();
        OperationConfirmModal.resetAllRemember({ saveLocalStorage } as never);

        for (const key of OPERATION_CONFIRM_REMEMBER_KEYS) {
            expect(saveLocalStorage).toHaveBeenCalledWith(
                STORAGE_KEY_PREFIXES.operationConfirm + key,
                null,
            );
        }
        expect(saveLocalStorage).toHaveBeenCalledTimes(OPERATION_CONFIRM_REMEMBER_KEYS.length);
    });

    it('清单包含当前产品里实际使用的四个入口', () => {
        expect([...OPERATION_CONFIRM_REMEMBER_KEYS]).toEqual(expect.arrayContaining([
            'style-distiller-confirm',
            'force-cancel-deconstruction',
            'kb-start-deconstruction',
            'recognition-enable-llm',
        ]));
    });

    it('resetRemember 支持注入 app，供设置页/测试使用', () => {
        const saveLocalStorage = vi.fn();
        OperationConfirmModal.resetRemember('recognition-enable-llm', { saveLocalStorage } as never);
        expect(saveLocalStorage).toHaveBeenCalledWith(
            `${STORAGE_KEY_PREFIXES.operationConfirm}recognition-enable-llm`,
            null,
        );
    });
});
