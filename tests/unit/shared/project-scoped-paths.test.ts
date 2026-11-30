import { describe, expect, it } from 'vitest';
import {
    agentAttachmentFolderFor,
    agentSessionPathFor,
    agentSpillFolderFor,
} from '@/shared/project-scoped-paths';

describe('project-scoped paths — slug 碰撞', () => {
    it('空格与连字符归一后仍按稳定哈希区分项目', () => {
        const a = '长篇小说/书 A';
        const b = '长篇小说/书-A';
        expect(agentSessionPathFor(a)).not.toBe(agentSessionPathFor(b));
        expect(agentAttachmentFolderFor(a)).not.toBe(agentAttachmentFolderFor(b));
        expect(agentSpillFolderFor(a)).not.toBe(agentSpillFolderFor(b));
    });

    it('同一项目路径稳定', () => {
        expect(agentSessionPathFor('长篇小说/书A')).toBe(agentSessionPathFor('长篇小说/书A'));
    });
});
