import { describe, it, expect, vi } from 'vitest';

// settings-service 反向引用 main.ts 的 DEFAULT_PROVIDERS；用最小桩替代，避免加载构建产物。
vi.mock('../../../main', () => ({
    DEFAULT_PROVIDERS: {
        volc: { id: 'volc', name: '火山引擎', endpoint: '', models: ['volc-model'], maxContext: 1, maxOutput: 1 },
    },
    default: class NovelWriterPlugin {},
}));

import {
    SettingsService,
    deepMergeSettings,
    getDefaultSettings,
} from '../../../core/settings-service';
import { CURRENT_SCHEMA_VERSION } from '../../../shared/settings-migrator';

/**
 * D5 — 设置嵌套字段深合并 + 迁移结果回写。
 */

describe('deepMergeSettings', () => {
    it('嵌套对象递归补齐默认值，用户已设字段保留', () => {
        const merged = deepMergeSettings(
            { nested: { x: 1, y: 2 }, top: 'default' },
            { nested: { y: 9 } },
        );

        expect(merged).toEqual({ nested: { x: 1, y: 9 }, top: 'default' });
    });

    it('数组整体替换，不按索引合并', () => {
        const merged = deepMergeSettings({ models: ['a', 'b', 'c'] }, { models: ['z'] });

        expect(merged.models).toEqual(['z']);
    });

    it('undefined 不覆盖默认值', () => {
        const merged = deepMergeSettings({ keep: 'default', x: 1 }, { keep: undefined, x: 2 });

        expect(merged).toEqual({ keep: 'default', x: 2 });
    });
});

interface Harness {
    service: SettingsService;
    saved: Array<Record<string, unknown>>;
    current: () => Record<string, unknown> | undefined;
}

function createService(rawData: Record<string, unknown> | null): Harness {
    const saved: Array<Record<string, unknown>> = [];
    let current: Record<string, unknown> | undefined;

    const service = new SettingsService({
        crypto: {
            decryptWithoutPrompt: async (value: string) => value,
            hasSessionPassword: () => false,
            encrypt: async (value: string) => value,
        } as never,
        providerManager: {
            syncCustomModelsOnRestart: () => undefined,
            updateModelLimits: () => undefined,
        } as never,
        cacheManager: null,
        settingsWriter: {
            enqueueAutoClean: (operation: () => Promise<unknown>) => operation(),
        } as never,
        getSettings: () => current as never,
        setSettings: (value) => { current = value as unknown as Record<string, unknown>; },
        loadData: async () => rawData,
        saveData: async (data: unknown) => { saved.push(data as Record<string, unknown>); },
    });

    return { service, saved, current: () => current };
}

describe('SettingsService.loadSettings — D5 迁移回写', () => {
    it('旧版配置缺少新字段 → 内存补全默认值，并回写一次磁盘', async () => {
        const { service, saved, current } = createService({
            schemaVersion: 3,
            maxContext: 64000,
            promptManagerConfig: {},
        });

        await service.loadSettings();

        const defaults = getDefaultSettings();
        const loaded = current()!;
        // 用户显式设置保留
        expect(loaded.maxContext).toBe(64000);
        // 嵌套对象缺失字段回落默认值（deepMerge 生效，不再是 undefined）
        expect(Object.keys(loaded.promptManagerConfig as object).sort())
            .toEqual(Object.keys(defaults.promptManagerConfig as object).sort());

        expect(saved).toHaveLength(1);
        expect(saved[0].schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    });

    it('已是当前版本且字段完整 → 不重复回写', async () => {
        const { service, saved } = createService({
            ...(getDefaultSettings() as unknown as Record<string, unknown>),
            schemaVersion: CURRENT_SCHEMA_VERSION,
        });

        await service.loadSettings();

        expect(saved).toHaveLength(0);
    });

    it('更高版本配置：启动不回写，显式保存不降级且保留未知字段', async () => {
        const futureVersion = CURRENT_SCHEMA_VERSION + 10;
        const { service, saved, current } = createService({
            schemaVersion: futureVersion,
            futureOnlyField: 'keep-me',
        });

        await service.loadSettings();
        expect(saved).toHaveLength(0);

        await service.saveSettings();
        const written = saved[saved.length - 1];
        expect(written.schemaVersion).toBe(futureVersion);
        expect(written.futureOnlyField).toBe('keep-me');
        expect(current()).toBeDefined();
    });
});

describe('SettingsService — 密钥不降级（2026-10-29 修复 API Key 失效）', () => {
    const CIPHER = 'aes256v2:210000:c2FsdA==:aXY=:Y3Q=';

    function harness(raw: Record<string, unknown>, crypto: Record<string, unknown>) {
        const saved: Array<Record<string, unknown>> = [];
        let current: Record<string, unknown> | undefined;
        const service = new SettingsService({
            crypto: crypto as never,
            providerManager: {
                syncCustomModelsOnRestart: () => undefined,
                updateModelLimits: () => undefined,
            } as never,
            cacheManager: null,
            settingsWriter: {
                enqueueAutoClean: (op: () => Promise<unknown>) => op(),
            } as never,
            getSettings: () => current as never,
            setSettings: (v) => { current = v as unknown as Record<string, unknown>; },
            loadData: async () => raw,
            saveData: async (d: unknown) => { saved.push(d as Record<string, unknown>); },
        });
        return { service, saved, current: () => current };
    }

    it('磁盘上原本是密文、本次未解锁 → 保存时保留旧密文，绝不写明文', async () => {
        const { service, saved, current } = harness(
            { schemaVersion: CURRENT_SCHEMA_VERSION, apiKey: CIPHER, providerKeys: { volc: CIPHER } },
            {
                // 未解锁：静默解密原样返回密文
                decryptWithoutPrompt: async (v: string) => v,
                hasSessionPassword: () => false,
                // 拿不到口令 → strict 返回 null
                encryptStrict: async () => null,
                encrypt: async (v: string) => v,
            },
        );

        await service.loadSettings();
        // 用户在界面上把密钥改成了明文（模拟编辑后保存）
        (current() as Record<string, unknown>).apiKey = 'sk-brand-new';
        (current() as Record<string, unknown>).providerKeys = { volc: 'sk-brand-new' };
        await service.saveSettings();

        const written = saved[saved.length - 1];
        // 关键：不能把明文写回磁盘（否则加密值被降级）
        expect(written.apiKey).toBe(CIPHER);
        expect((written.providerKeys as Record<string, string>).volc).toBe(CIPHER);
    });

    it('混合态：已有密文时新增密钥不得明文落盘（2026-11-10 安全审计 F1）', async () => {
        const { service, saved, current } = harness(
            // 一个字段是 v2 密文、另一个是历史明文：混合态
            { schemaVersion: CURRENT_SCHEMA_VERSION, apiKey: CIPHER, providerKeys: { volc: 'sk-old-plain' } },
            {
                decryptWithoutPrompt: async (v: string) => v,
                hasSessionPassword: () => false,
                // 未解锁且用户取消口令
                encryptStrict: async () => null,
                encrypt: async (v: string) => v,
            },
        );

        await service.loadSettings();
        (current() as Record<string, unknown>).providerKeys = {
            volc: 'sk-old-plain',
            newProvider: 'sk-demo-new',
        };
        await service.saveSettings();

        const written = saved[saved.length - 1];
        const keys = written.providerKeys as Record<string, string>;
        // 新密钥没有旧值可保留 → 拒绝写入，而不是明文落盘
        expect(keys.newProvider).toBe('');
        expect(JSON.stringify(written)).not.toContain('sk-demo-new');
        // 历史明文保持原样，不因本次保存丢失
        expect(keys.volc).toBe('sk-old-plain');
    });

    it('磁盘上原本是明文（从没用过口令）→ 仍按明文保存（兼容旧行为）', async () => {        const { service, saved, current } = harness(
            { schemaVersion: CURRENT_SCHEMA_VERSION, apiKey: 'sk-plain' },
            {
                decryptWithoutPrompt: async (v: string) => v,
                hasSessionPassword: () => false,
                encryptStrict: async () => null,
                encrypt: async (v: string) => v,
            },
        );

        await service.loadSettings();
        (current() as Record<string, unknown>).apiKey = 'sk-plain-2';
        await service.saveSettings();

        expect(saved[saved.length - 1].apiKey).toBe('sk-plain-2');
    });

    it('有会话口令 → 明文会被加密后落盘', async () => {
        const { service, saved, current } = harness(
            { schemaVersion: CURRENT_SCHEMA_VERSION, apiKey: CIPHER },
            {
                decryptWithoutPrompt: async () => 'sk-decrypted',
                hasSessionPassword: () => true,
                encryptStrict: async (v: string) => 'enc:' + v,
                encrypt: async (v: string) => 'enc:' + v,
            },
        );

        await service.loadSettings();
        (current() as Record<string, unknown>).apiKey = 'sk-typed';
        await service.saveSettings();

        expect(saved[saved.length - 1].apiKey).toBe('enc:sk-typed');
    });

    it('hasEncryptedSecrets / lockedSecretCount 反映磁盘密文', async () => {
        const { service } = harness(
            { schemaVersion: CURRENT_SCHEMA_VERSION, apiKey: CIPHER, providerKeys: { volc: 'sk-plain' } },
            {
                decryptWithoutPrompt: async (v: string) => v,
                hasSessionPassword: () => false,
                encryptStrict: async () => null,
                encrypt: async (v: string) => v,
            },
        );
        await service.loadSettings();
        expect(service.hasEncryptedSecrets()).toBe(true);
        expect(service.lockedSecretCount()).toBe(1);
        expect(service.findExistingCiphertext()).toBe(CIPHER);
    });

    it('三个向量密钥各写各的字段，互不覆盖（曾把豆包写成 OpenAI）', async () => {
        const { service, saved, current } = harness(
            { schemaVersion: CURRENT_SCHEMA_VERSION },
            {
                decryptWithoutPrompt: async (v: string) => v,
                hasSessionPassword: () => true,
                encryptStrict: async (v: string) => 'enc:' + v,
                encrypt: async (v: string) => v,
            },
        );

        await service.loadSettings();
        Object.assign(current() as Record<string, unknown>, {
            vectorOpenaiApiKey: 'sk-openai',
            vectorDoubaoApiKey: 'sk-doubao',
            vectorQwenApiKey: 'sk-qwen',
        });
        await service.saveSettings();

        const written = saved[saved.length - 1];
        expect(written.vectorOpenaiApiKey).toBe('enc:sk-openai');
        expect(written.vectorDoubaoApiKey).toBe('enc:sk-doubao');
        expect(written.vectorQwenApiKey).toBe('enc:sk-qwen');
    });
});
// 2026-11-16：用户反馈「输入口令解锁要连输两次」。
// 根因：loadSettings 解密后没有回写 rawSecrets，lockedSecretCount() 仍按解密前
// 的磁盘密文计数 → 界面一直显示「已加密锁定」，用户只能再输一次。
describe('SettingsService — 解锁后锁定计数归零（单次解锁）', () => {
    const CIPHER = 'aes256v2:210000:c2FsdA==:aXY=:Y3Q=';

    it('有会话口令时解密成功 → lockedSecretCount 归零', async () => {
        let current: Record<string, unknown> | undefined;
        const service = new SettingsService({
            crypto: {
                // 模拟「已解锁」：密文解成明文，其余原样返回
                decryptWithoutPrompt: async (value: string) => (value === CIPHER ? 'sk-plain' : value),
                hasSessionPassword: () => true,
                encryptStrict: async (value: string) => value,
            } as never,
            providerManager: { syncCustomModelsOnRestart: () => undefined, updateModelLimits: () => undefined } as never,
            cacheManager: null,
            settingsWriter: { enqueueAutoClean: (operation: () => Promise<unknown>) => operation() } as never,
            getSettings: () => current as never,
            setSettings: (value) => { current = value as unknown as Record<string, unknown>; },
            loadData: async () => ({
                schemaVersion: CURRENT_SCHEMA_VERSION,
                apiKey: CIPHER,
                providerKeys: { deepseek: CIPHER },
            }),
            saveData: async () => undefined,
        });

        await service.loadSettings();

        // 解密后内存是明文
        expect(current?.apiKey).toBe('sk-plain');
        expect((current?.providerKeys as Record<string, string> | undefined)?.deepseek).toBe('sk-plain');
        // 关键：解锁后不应再报「还有 N 项锁定」
        expect(service.lockedSecretCount()).toBe(0);
        expect(service.hasEncryptedSecrets()).toBe(false);
    });

    it('没有会话口令 → 保持密文与原锁定计数', async () => {
        let current: Record<string, unknown> | undefined;
        const service = new SettingsService({
            crypto: {
                decryptWithoutPrompt: async (value: string) => value,
                hasSessionPassword: () => false,
                encryptStrict: async (value: string) => value,
            } as never,
            providerManager: { syncCustomModelsOnRestart: () => undefined, updateModelLimits: () => undefined } as never,
            cacheManager: null,
            settingsWriter: { enqueueAutoClean: (operation: () => Promise<unknown>) => operation() } as never,
            getSettings: () => current as never,
            setSettings: (value) => { current = value as unknown as Record<string, unknown>; },
            loadData: async () => ({ schemaVersion: CURRENT_SCHEMA_VERSION, apiKey: CIPHER }),
            saveData: async () => undefined,
        });

        await service.loadSettings();

        expect(current?.apiKey).toBe(CIPHER);
        expect(service.lockedSecretCount()).toBe(1);
    });
});

// 2026-11-17：用户反馈「解锁成功后又要求再输一遍口令」。
// 根因在 CryptoService.decryptV2：已解锁状态下单条密文解不开会 clearSessionPassword()
// 并再弹框（那条密文其实用了旧口令，重输同一口令永远解不开）。
// SettingsService 侧配套：把「已解锁却仍解不开」的字段记下来，界面如实提示重新填写。
describe('SettingsService — 已解锁但部分密文不匹配', () => {
    const CIPHER = 'aes256v2:210000:c2FsdA==:aXY=:Y3Q=';

    let decryptedOnce = false;
    function harness(decrypt: (v: string) => Promise<string>) {
        let current: Record<string, unknown> | undefined;
        const service = new SettingsService({
            crypto: {
                decryptWithoutPrompt: decrypt,
                hasSessionPassword: () => true,
                encryptStrict: async (v: string) => v,
            } as never,
            providerManager: { syncCustomModelsOnRestart: () => undefined, updateModelLimits: () => undefined } as never,
            cacheManager: null,
            settingsWriter: { enqueueAutoClean: (op: () => Promise<unknown>) => op() } as never,
            getSettings: () => current as never,
            setSettings: (v) => { current = v as unknown as Record<string, unknown>; },
            loadData: async () => ({ schemaVersion: CURRENT_SCHEMA_VERSION, providerKeys: { volc: CIPHER, deepseek: CIPHER } }),
            saveData: async () => undefined,
        });
        return { service, current: () => current };
    }

    it('一条解开、一条解不开 → 只记录解不开的那条', async () => {
        const { service } = harness(async (v) => {
            // 只把第一条密文解开，其余原样返回（旧口令密文）
            if (v === CIPHER && !decryptedOnce) {
                decryptedOnce = true;
                return 'sk-plain';
            }
            return v;
        });

        await service.loadSettings();

        expect(service.mismatchedSecretCount()).toBe(1);
        expect(service.mismatchedSecretLabels()[0]).toContain('deepseek');
    });

    it('全部解开 → 不匹配计数为 0（不应误报）', async () => {
        const { service } = harness(async () => 'sk-plain');
        await service.loadSettings();
        expect(service.mismatchedSecretCount()).toBe(0);
    });
});


describe('SettingsService — 自定义供应商 headers 加密（2026-12 安全补口）', () => {
    const CIPHER = 'aes256v2:210000:c2FsdA==:aXY=:Y3Q=';

    function harness(
        raw: Record<string, unknown>,
        crypto: { decrypt?: (v: string) => Promise<string>; password?: boolean; encrypt?: (v: string) => Promise<string | null> },
    ) {
        const saved: Array<Record<string, unknown>> = [];
        let current: Record<string, unknown> | undefined;
        const service = new SettingsService({
            crypto: {
                decryptWithoutPrompt: crypto.decrypt ?? (async (v: string) => v),
                hasSessionPassword: () => crypto.password ?? false,
                encryptStrict: crypto.encrypt ?? (async (v: string) => `aes256v2:${v}`),
                encrypt: async (v: string) => v,
            } as never,
            providerManager: { syncCustomModelsOnRestart: () => undefined, updateModelLimits: () => undefined } as never,
            cacheManager: null,
            settingsWriter: { enqueueAutoClean: (op: () => Promise<unknown>) => op() } as never,
            getSettings: () => current as never,
            setSettings: (v) => { current = v as unknown as Record<string, unknown>; },
            loadData: async () => raw,
            saveData: async (d: unknown) => { saved.push(d as Record<string, unknown>); },
        });
        return { service, saved, current: () => current as Record<string, unknown> };
    }

    function baseRaw(customProviders: unknown[]): Record<string, unknown> {
        return {
            ...(getDefaultSettings() as unknown as Record<string, unknown>),
            schemaVersion: CURRENT_SCHEMA_VERSION,
            customProviders,
        };
    }

    it('加载时解密敏感 header，保留非敏感 header 明文', async () => {
        const { service, current } = harness(
            baseRaw([{ id: 'p1', headers: { Authorization: CIPHER, 'X-Trace': 'trace-1' } }]),
            {
                decrypt: async (v: string) => v === CIPHER ? 'sk-secret' : v,
                password: true,
            },
        );

        await service.loadSettings();

        const providers = current().customProviders as Array<{ headers: Record<string, string> }>;
        expect(providers[0].headers.Authorization).toBe('sk-secret');
        expect(providers[0].headers['X-Trace']).toBe('trace-1');
        expect(service.mismatchedSecretCount()).toBe(0);
    });

    it('保存时敏感 header 加密落盘，非敏感 header 保持原样', async () => {
        const { service, saved, current } = harness(
            baseRaw([{ id: 'p1', headers: { Authorization: 'sk-secret', 'X-Trace': 'trace-1' } }]),
            {
                decrypt: async (v: string) => v,
                password: true,
                encrypt: async (v: string) => `aes256v2:${v}`,
            },
        );

        await service.loadSettings();
        await service.saveSettings();

        const written = saved[saved.length - 1];
        const providers = written.customProviders as Array<{ headers: Record<string, string> }>;
        expect(providers[0].headers.Authorization).toBe('aes256v2:sk-secret');
        expect(providers[0].headers['X-Trace']).toBe('trace-1');
        expect(JSON.stringify(written)).not.toContain('"Authorization":"sk-secret"');
    });

    it('锁定态改动 header：保留旧密文并上报 droppedSecrets，绝不写明文', async () => {
        const { service, saved, current } = harness(
            baseRaw([{ id: 'p1', headers: { Authorization: CIPHER } }]),
            {
                decrypt: async (v: string) => v,
                password: false,
                encrypt: async () => null,
            },
        );

        await service.loadSettings();
        const providers = current().customProviders as Array<{ headers: Record<string, string> }>;
        providers[0].headers.Authorization = 'sk-new-plain';
        const outcome = await service.saveSettings();

        const written = saved[saved.length - 1];
        const savedProviders = written.customProviders as Array<{ headers: Record<string, string> }>;
        expect(savedProviders[0].headers.Authorization).toBe(CIPHER);
        expect(outcome.droppedSecrets).toContain('customProviders.p1.headers.authorization');
        expect(JSON.stringify(written)).not.toContain('sk-new-plain');
    });
});
