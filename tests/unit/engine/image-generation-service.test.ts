import { describe, expect, it } from 'vitest';
import { generateImage } from '@/engine/image-generation-service';

describe('image-generation-service — 锁定态密钥', () => {
    it('密文自定义请求头在发请求前失败', async () => {
        await expect(generateImage({
            endpoint: 'https://api.example.com/v1',
            apiKey: '',
            model: 'img-model',
            headers: { Authorization: 'aes256v2:1:s:i:ct' },
        }, '一座城')).rejects.toThrow('加密锁定');
    });

    it('密文 Key 在发请求前失败，不把密文发往第三方', async () => {
        await expect(generateImage({
            endpoint: 'https://api.example.com/v1',
            apiKey: 'aes256v2:1:s:i:ct',
            model: 'img-model',
        }, '一座城')).rejects.toThrow('加密锁定');
    });
});
