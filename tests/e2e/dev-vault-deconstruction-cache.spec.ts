/**
 * dev-vault-deconstruction-cache.spec.ts — 拆解缓存命中真实落盘复核
 *
 * 只在 E2E_DEV_VAULT_MOCK=<开发仓路径> 时运行；默认 skip。
 * 用真实 DeconstructionScheduler + KnowledgeBaseManager 跑两遍同一本书：
 *   1. 第一遍生成「风格指纹.json」；
 *   2. 删除报告后第二遍命中内存缓存；
 *   3. 断言报告被重新写盘（旧实现缓存命中直接 return，报告永久缺失）。
 * 不依赖 AI（向量/LLM 均关闭，只跑统计拆解）。临时书在 finally 删除。
 */
import { test, expect } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
    isObsidianE2EEnabled,
    launchObsidian,
    waitForPluginLoaded,
} from './utils/obsidian-app';
import { writeMockPluginData } from './utils/mock-ai';

const DEV_VAULT = String(process.env.E2E_DEV_VAULT_MOCK || '').trim();
const RUN = isObsidianE2EEnabled() && DEV_VAULT.length > 0 && fs.existsSync(DEV_VAULT);

test.describe('开发仓拆解缓存命中复核', () => {
    test.skip(!RUN, '未设置 E2E_DEV_VAULT_MOCK 或 Obsidian E2E 未启用，跳过开发仓复核');

    test('同一本书第二次拆解命中缓存时，报告仍会重新写盘', async () => {
        const dataPath = path.join(DEV_VAULT, '.obsidian', 'plugins', 'novel-writer-ai', 'data.json');
        const original = fs.existsSync(dataPath) ? fs.readFileSync(dataPath, 'utf8') : null;
        let session: Awaited<ReturnType<typeof launchObsidian>> | null = null;
        const bookName = `E2E缓存复核${Date.now()}`;
        try {
            writeMockPluginData({ path: DEV_VAULT }, 'http://127.0.0.1:9', {
                firstRunComplete: true,
                stepGateMode: 'off',
            });
            session = await launchObsidian({ path: DEV_VAULT });
            const { page } = session;
            await waitForPluginLoaded(page);

            const result = await page.evaluate(async ({ bookName }) => {
                const app = (window as unknown as { app: any }).app;
                const plugin = app.plugins.plugins['novel-writer-ai'];
                const manager = plugin.knowledgeBaseManager;
                const scheduler = plugin.deconstructionScheduler;
                if (!manager || !scheduler) {
                    return { error: '知识库管理器或拆解调度器未就绪' };
                }

                const engine = plugin.settings.deconstructionEngine ?? (plugin.settings.deconstructionEngine = {});
                engine.vectorEnabled = false;
                engine.llmEnabled = false;
                engine.enabledDimensions = ['style'];
                engine.includeCommercial = false;
                engine.includeReadability = false;
                engine.includeZhuque = false;
                engine.maxConcurrency = 1;
                engine.dimensionConcurrency = 1;
                await plugin.saveSettings();

                const sourceText = Array.from({ length: 80 }, (_, i) => (
                    `第${i + 1}段：雨落在码头的铁皮棚上，林深把钥匙按进掌心，远处货轮的信号灯一明一灭。`
                )).join('\n\n');
                const book = await manager.addBook({
                    name: bookName,
                    author: 'E2E',
                    wordCount: sourceText.length,
                    themeTags: [],
                    techniqueTags: [],
                    customTags: [],
                    synopsis: '',
                });

                const waitDone = async (): Promise<string> => {
                    for (let i = 0; i < 120; i += 1) {
                        const current = await manager.getBook(book.id);
                        const status = current?.breakdownStatus;
                        if (status === 'completed' || status === 'failed') return status;
                        await new Promise(resolve => setTimeout(resolve, 500));
                    }
                    return 'timeout';
                };

                const baseDir = manager.getBaseDir() || '写作知识库';
                const reportPath = `${baseDir}/${book.name}/风格指纹.json`;
                const adapter = app.vault.adapter;

                await scheduler.addTask(book.id, sourceText, ['style']);
                const first = await waitDone();
                const existed = await adapter.exists(reportPath);
                if (existed) await adapter.remove(reportPath);

                await scheduler.addTask(book.id, sourceText, ['style']);
                const second = await waitDone();
                const recreated = await adapter.exists(reportPath);

                await manager.deleteBook(book.id).catch(() => undefined);
                return { first, second, existed, recreated };
            }, { bookName });

            expect(result.error).toBeUndefined();
            expect(result.first).toBe('completed');
            expect(result.second).toBe('completed');
            expect(result.existed).toBe(true);
            expect(result.recreated).toBe(true);
        } finally {
            await session?.close().catch(() => undefined);
            if (original === null) fs.rmSync(dataPath, { force: true });
            else fs.writeFileSync(dataPath, original, 'utf8');
        }
    });
});
