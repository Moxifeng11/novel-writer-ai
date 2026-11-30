/**
 * cloud-llm-models.test.ts — 「LLM 增强只能用云端模型」的选项过滤
 *
 * 向量模型（bge-m3）本地是对的；LLM 增强要求严格 JSON 结构化输出，
 * 只能列云端 provider 的启用模型，且要排除本地模型名与被禁用模型。
 */
import { describe, expect, it } from 'vitest';
import { filterCloudModels, listCloudLlmModels, looksLikeLocalModelName } from '@/shared/model-source';

const settings = {
    providerKeys: { volc: 'key-volc', openai: 'key-openai' },
    customProviders: [
        {
            id: 'volc',
            name: '火山引擎',
            endpoint: 'https://ark.cn-beijing.volces.com/api/v3',
            models: ['deepseek-v4-pro', 'doubao-pro'],
            disabledModels: ['doubao-pro'],
        },
        {
            id: 'openai',
            name: 'OpenAI',
            endpoint: 'https://api.openai.com/v1',
            models: ['gpt-4o', 'qwen2.5:7b'],
        },
        {
            id: 'ollama',
            name: 'Ollama',
            endpoint: 'https://proxy.example.com/v1',
            models: ['llama3:70b', 'qwen2.5:14b'],
        },
        {
            id: 'lan',
            name: '局域网',
            endpoint: 'http://192.168.1.8:11434/v1',
            models: ['private-model'],
        },
    ],
};

describe('listCloudLlmModels', () => {
    it('只保留云端 provider 的启用模型，本地/禁用/本地名全部排除', () => {
        const models = listCloudLlmModels(settings).map(option => option.model);
        expect(models).toContain('deepseek-v4-pro');
        expect(models).toContain('gpt-4o');
        expect(models).not.toContain('doubao-pro'); // disabled
        expect(models).not.toContain('qwen2.5:7b'); // 名字像本地模型
        expect(models).not.toContain('llama3:70b'); // ollama provider
        expect(models).not.toContain('qwen2.5:14b'); // ollama provider
        expect(models).not.toContain('private-model'); // 私网端点
    });

    it('附带 provider 名称/端点/密钥，便于运行时路由', () => {
        const option = listCloudLlmModels(settings).find(item => item.model === 'gpt-4o');
        expect(option).toMatchObject({
            providerId: 'openai',
            providerName: 'OpenAI',
            endpoint: 'https://api.openai.com/v1',
            apiKey: 'key-openai',
        });
    });

    it('同模型去重，按 provider 名/模型名排序', () => {
        const models = listCloudLlmModels({
            customProviders: [
                { id: 'b', name: 'B', endpoint: 'https://b.example.com', models: ['same', 'b-model'] },
                { id: 'a', name: 'A', endpoint: 'https://a.example.com', models: ['same'] },
            ],
        });
        expect(models.map(item => item.model)).toEqual(['b-model', 'same']);
        expect(models.find(item => item.model === 'same')?.providerId).toBe('b');
    });

    it('空设置返回空数组', () => {
        expect(listCloudLlmModels({})).toEqual([]);
    });

    it('looksLikeLocalModelName 不误伤常见云端模型', () => {
        expect(looksLikeLocalModelName('deepseek-v4.1-flash')).toBe(false);
        expect(looksLikeLocalModelName('gpt-4o')).toBe(false);
        expect(looksLikeLocalModelName('claude-sonnet-4.5')).toBe(false);
    });
});

describe('filterCloudModels', () => {
    const models = listCloudLlmModels(settings);

    it('按供应商或模型名过滤（大小写不敏感）', () => {
        expect(filterCloudModels(models, '火山').map(item => item.model)).toEqual(['deepseek-v4-pro']);
        expect(filterCloudModels(models, 'GPT').map(item => item.model)).toEqual(['gpt-4o']);
        expect(filterCloudModels(models, '')).toHaveLength(models.length);
    });

    it('无匹配返回空数组', () => {
        expect(filterCloudModels(models, 'not-a-model')).toEqual([]);
    });
});
