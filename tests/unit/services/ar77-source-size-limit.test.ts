/**
 * ar77-source-size-limit.test.ts — 导入源文件大小上限（AR77 缺陷 134）
 *
 * ## 真实复现
 *
 * 用户书库 `指纹资料库/` 有 7 本书，实测导入时**只成功 3 本**：
 *
 * | 书 | 大小 | 结果 |
 * |---|---|---|
 * | 完美世界 | 14.2 MB | ❌ 被拒 |
 * | 将夜 | 8.0 MB | ✅ |
 * | 武动乾坤 | 8.4 MB | ✅ |
 * | 紫川 | 10.9 MB | ❌ 被拒 |
 * | 莽荒纪 | 9.4 MB | ✅ |
 * | 诡秘之主 | 14.3 MB | ❌ 被拒 |
 * | 雪中悍刀行 | 14.4 MB | ❌ 被拒 |
 *
 * 旧上限 `MAX_SOURCE_FILE_SIZE = 10MB`——一部三四百万字的完结长篇，纯 UTF-8
 * 中文正文就有 10~20MB，10MB 等于把「千万字级」这个插件明确要支持的量级挡在门外。
 *
 * ## 新口径
 *
 * 100MB，与 `MAX_SOURCE_TEXT_LENGTH`（2000 万字 ≈ 40~60MB UTF-8）同量级。
 * 仍保留上限是因为读取是全量 `file.text()`，没有上限时误选几百 MB 文件会 OOM。
 */
import { describe, expect, it } from 'vitest';
import { MAX_SOURCE_FILE_SIZE } from '@/services/knowledge-base-manager';

const MB = 1024 * 1024;

describe('AR77：导入源文件大小上限', () => {
    it('上限至少 100MB（能容纳千万字级长篇）', () => {
        expect(MAX_SOURCE_FILE_SIZE).toBeGreaterThanOrEqual(100 * MB);
    });

    it('真实书库里那 4 本超过 10MB 的书现在都在上限内', () => {
        // 实测大小（MB）：14.4 / 14.3 / 14.2 / 10.9
        const rejectedBefore = [14.4, 14.3, 14.2, 10.9];
        for (const mb of rejectedBefore) {
            expect(Math.round(mb * MB)).toBeLessThan(MAX_SOURCE_FILE_SIZE);
        }
    });

    it('仍然挡住明显异常的大文件（OOM 兜底）', () => {
        // 500MB 的视频/镜像文件不该被当成小说读进内存
        expect(500 * MB).toBeGreaterThan(MAX_SOURCE_FILE_SIZE);
    });

    it('与文本长度上限同量级（不是功能性瓶颈）', () => {
        // 2000 万字 ≈ 40~60MB UTF-8，上限应明显高于它
        const charsUpperBound = 20_000_000 * 3; // 每字最多 3 字节
        expect(MAX_SOURCE_FILE_SIZE).toBeGreaterThan(charsUpperBound);
    });
});
