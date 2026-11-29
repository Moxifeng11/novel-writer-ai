/**
 * read-only-guard.test.ts — 只读判定的唯一口径
 *
 * 背景：只读模式此前在命令路由、命令面板、项目速览、世界地图各写一遍，
 * 其中 executeCommandAsync 完全漏判。这里锁住集中后的判定语义：
 * read 放行、写正文/写设定阻止、admin 默认放行（命令面板可显式收紧）。
 */
import { describe, expect, it } from 'vitest';
import {
    isReadOnlyBlocked,
    isReadOnlyMode,
    readOnlyCommandBlockedMessage,
    readOnlyCommandDenyReason,
} from '../../../shared/read-only-guard';
import { t, translate } from '../../../i18n';

describe('isReadOnlyMode', () => {
    it('仅严格 true 视为开启', () => {
        expect(isReadOnlyMode({ readOnlyMode: true })).toBe(true);
        expect(isReadOnlyMode({ readOnlyMode: false })).toBe(false);
        expect(isReadOnlyMode({})).toBe(false);
        expect(isReadOnlyMode(null)).toBe(false);
        expect(isReadOnlyMode(undefined)).toBe(false);
    });
});

describe('isReadOnlyBlocked', () => {
    it('只读关闭时任何动作都放行', () => {
        for (const kind of ['read', 'write-prose', 'write-setting', 'admin'] as const) {
            expect(isReadOnlyBlocked({ readOnlyMode: false }, kind)).toBe(false);
        }
    });

    it('只读开启：read 放行，写正文/写设定阻止', () => {
        const settings = { readOnlyMode: true };
        expect(isReadOnlyBlocked(settings, 'read')).toBe(false);
        expect(isReadOnlyBlocked(settings, 'write-prose')).toBe(true);
        expect(isReadOnlyBlocked(settings, 'write-setting')).toBe(true);
    });

    it('admin 默认放行：只读保护作品内容，不阻止项目管理', () => {
        const settings = { readOnlyMode: true };
        expect(isReadOnlyBlocked(settings, 'admin')).toBe(false);
    });

    it('blockAdmin=true 时连 admin 一起拦（命令面板历史语义）', () => {
        const settings = { readOnlyMode: true };
        expect(isReadOnlyBlocked(settings, 'admin', { blockAdmin: true })).toBe(true);
        expect(isReadOnlyBlocked(settings, 'admin', { blockAdmin: false })).toBe(false);
    });

    it('只读关闭时 blockAdmin 无效', () => {
        expect(isReadOnlyBlocked({ readOnlyMode: false }, 'admin', { blockAdmin: true })).toBe(false);
    });
});

describe('命令路由拒绝文案', () => {
    it('中文提示包含原因与关闭路径', () => {
        const message = readOnlyCommandBlockedMessage();
        expect(message).toBe(t('common.readOnlyCommandBlocked'));
        expect(message).toContain('只读模式已开启');
        expect(message).toContain('可在设置中关闭');
    });

    it('英文资源可独立解析', () => {
        expect(translate('en-US', 'common.readOnlyCommandBlocked')).toContain('Read-only mode is on');
    });

    it('denyReason：写动作返回文案，读动作返回 null', () => {
        const settings = { readOnlyMode: true };
        expect(readOnlyCommandDenyReason(settings, 'write-prose')).toBe(readOnlyCommandBlockedMessage());
        expect(readOnlyCommandDenyReason(settings, 'write-setting')).toBe(readOnlyCommandBlockedMessage());
        expect(readOnlyCommandDenyReason(settings, 'read')).toBeNull();
        expect(readOnlyCommandDenyReason(settings, 'admin')).toBeNull();
        expect(readOnlyCommandDenyReason({ readOnlyMode: false }, 'write-prose')).toBeNull();
    });

    it('denyReason 可对 admin 收紧（命令面板）', () => {
        expect(readOnlyCommandDenyReason({ readOnlyMode: true }, 'admin', { blockAdmin: true }))
            .toBe(readOnlyCommandBlockedMessage());
    });
});
