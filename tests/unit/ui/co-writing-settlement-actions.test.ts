import { describe, expect, it } from 'vitest';
import { shouldShowSettlementBadge } from '@/ui/co-writing/settlement-actions';

describe('settlement-actions — 待结算判定', () => {
    it('written 且未 settled 时显示待结算', () => {
        expect(shouldShowSettlementBadge('---\nstatus: written\n---\n')).toBe(true);
    });

    it('已完稿是旧结算值，不再显示待结算', () => {
        expect(shouldShowSettlementBadge('---\nstatus: 已完稿\n---\n')).toBe(false);
    });

    it('settled 时不显示', () => {
        expect(shouldShowSettlementBadge('---\nstatus: settled\n---\n')).toBe(false);
    });

    it('正文里出现 status: written 不影响 frontmatter 判定', () => {
        expect(shouldShowSettlementBadge('---\nstatus: settled\n---\n\nstatus: written')).toBe(false);
    });

    it('draft / 空内容不显示', () => {
        expect(shouldShowSettlementBadge('status: draft')).toBe(false);
        expect(shouldShowSettlementBadge('')).toBe(false);
    });
});
