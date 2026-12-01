/**
 * mcp-config：ID 冲突判定（表单编辑态不能改成他人 ID）
 */

import { describe, expect, it } from 'vitest';
import { hasMcpServerIdCollision, type McpServerConfig } from '@/shared/mcp-config';

const servers: McpServerConfig[] = [
    { id: 'a', name: 'A', transport: 'http', url: 'http://127.0.0.1/a' },
    { id: 'b', name: 'B', transport: 'http', url: 'http://127.0.0.1/b' },
];

describe('hasMcpServerIdCollision', () => {
    it('新建态命中已有 ID 视为冲突', () => {
        expect(hasMcpServerIdCollision(servers, 'a')).toBe(true);
        expect(hasMcpServerIdCollision(servers, 'c')).toBe(false);
    });

    it('编辑自身不算冲突', () => {
        expect(hasMcpServerIdCollision(servers, 'a', 'a')).toBe(false);
    });

    it('编辑时改成他人 ID 算冲突（避免写盘后被去重吞掉一条）', () => {
        expect(hasMcpServerIdCollision(servers, 'b', 'a')).toBe(true);
    });

    it('首尾空格按规范化后比较', () => {
        expect(hasMcpServerIdCollision(servers, ' a ')).toBe(true);
    });
});
