/**
 * map-image-prompt / image endpoint — 地图 AI 生图纯逻辑
 *
 * 验收：提示词包含地点关键字段、截断世界观；端点推导覆盖 /v1、/api/v3、完整图片端点。
 */
import { describe, it, expect } from 'vitest';
import { buildMapImagePrompt } from '../../../shared/map-image-prompt';
import { resolveImageEndpoint } from '../../../engine/image-generation-service';

describe('map-image-prompt', () => {
    it('包含地点字段与统一画风约束', () => {
        const prompt = buildMapImagePrompt({
            name: '山门',
            type: '城市',
            region: '东域',
            description: '山门与外界的分界',
            geography: '两山夹一关',
            residents: '青云宗',
        });
        expect(prompt).toContain('山门');
        expect(prompt).toContain('两山夹一关');
        expect(prompt).toContain('青云宗');
        expect(prompt).toContain('不要出现文字');
    });

    it('世界观超长截断', () => {
        const prompt = buildMapImagePrompt({ name: '山门', worldview: '灵'.repeat(600) });
        expect(prompt).toContain('…');
        expect(prompt.length).toBeLessThan(600);
    });
});

describe('resolveImageEndpoint', () => {
    it('Base URL 为 /v1 时直接追加图片路径', () => {
        expect(resolveImageEndpoint('https://api.openai.com/v1')).toBe('https://api.openai.com/v1/images/generations');
    });

    it('聊天完整端点去掉 /chat/completions', () => {
        expect(resolveImageEndpoint('https://api.deepseek.com/v1/chat/completions')).toBe('https://api.deepseek.com/v1/images/generations');
    });

    it('火山 /api/v3 走同版本图片端点', () => {
        expect(resolveImageEndpoint('https://ark.cn-beijing.volces.com/api/v3')).toBe('https://ark.cn-beijing.volces.com/api/v3/images/generations');
    });

    it('已是图片端点则原样返回', () => {
        expect(resolveImageEndpoint('https://gateway.example.com/v1/images/generations')).toBe('https://gateway.example.com/v1/images/generations');
    });
});
