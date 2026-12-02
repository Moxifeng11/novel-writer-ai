/**
 * world-map-modal.test.ts — 世界地图的只读守卫 / 树与网络视图 / 到访与相关要素
 *
 * 用假 DOM + Mock App 驱动真实 WorldMapModal：
 * - 只读模式：不同步大纲计划、生图/选图/移除/进入生成全部拦截；
 * - 树视图：层级、别名父节点、到访/计划徽标、详情字段与相关要素；
 * - 网络视图：布局切换、缩放、滚轮、节点拖动；
 * - 图片渲染：远程图、损坏回退、本地资源路径。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App, TFile } from 'obsidian';
import { t } from '@/i18n';
import { pjSceneVisitLedgerFile } from '@/shared/paths';
import { FakeEl, asFake, stubDocument } from './support/fake-dom';

const mocks = vi.hoisted(() => ({
    sync: vi.fn(async () => undefined),
    saveImage: vi.fn(async (_app: unknown, _project: string, _nodePath: string, _data: ArrayBuffer, _ext: string) => '01-世界架构/地点/附件/图.png'),
    clearImage: vi.fn(async (_app: unknown, _nodePath: string) => undefined),
    generateImage: vi.fn(async (_req: unknown, _prompt: string) => ({ data: new ArrayBuffer(4), mime: 'image/png' })),
    generatorCtor: vi.fn(),
    generatorOpen: vi.fn(),
}));

vi.mock('@/engine/scene-visit-sync', () => ({ syncOutlineSceneVisits: mocks.sync }));
vi.mock('@/engine/location-image-service', () => ({
    saveLocationImage: mocks.saveImage,
    clearLocationImage: mocks.clearImage,
}));
vi.mock('@/engine/image-generation-service', () => ({ generateImage: mocks.generateImage }));
vi.mock('@/ui/generate-location-modal', () => ({
    GenerateLocationModal: class {
        constructor(...args: unknown[]) {
            mocks.generatorCtor(...args);
        }
        open(): void {
            mocks.generatorOpen();
        }
    },
}));

import { WorldMapModal } from '@/ui/world-map-modal';

const PROJECT = '书';
const LOC_DIR = `${PROJECT}/01-世界架构/地点`;

interface Seed {
    file: string;
    body: string;
    frontmatter?: Record<string, unknown>;
}

function makeApp(seeds: Seed[]): { app: App; files: TFile[] } {
    const app = new App() as App & { vault: { _seedFile: (p: string, c: string) => TFile } };
    (app.vault.adapter as unknown as { getResourcePath: (p: string) => string }).getResourcePath = (p) => `app://${p}`;
    const files: TFile[] = [];
    for (const seed of seeds) {
        const file = app.vault._seedFile(seed.file, seed.body);
        files.push(file);
    }
    const byPath = new Map(seeds.map((seed, index) => [seed.file, { seed, file: files[index] }]));
    (app as unknown as { metadataCache: { getFileCache: (f: TFile) => unknown; getFirstLinkpathDest: (n: string) => TFile | null } }).metadataCache = {
        getFileCache: (file: TFile) => {
            const entry = byPath.get(file.path);
            return entry?.seed.frontmatter ? { frontmatter: entry.seed.frontmatter } : null;
        },
        getFirstLinkpathDest: (name: string) => files.find((f) => f.basename === name) ?? null,
    };
    return { app, files };
}

function makePlugin(readOnly = false) {
    return {
        settings: {
            readOnlyMode: readOnly,
            imageGenerationModel: '',
            imageGenerationProviderId: '',
            imageGenerationSize: '1024x1024',
            customProviders: [],
            apiEndpoint: 'https://api.example.com',
            apiKey: 'k',
        },
        _pendingEntityProject: null as string | null,
        getCurrentProviderId: () => 'p1',
        getAllProviders: () => [{ id: 'p1', endpoint: 'https://api.example.com' }],
    };
}

async function open(
    app: App,
    plugin: ReturnType<typeof makePlugin>,
    waitFor = t('worldMap.heading'),
): Promise<{ modal: WorldMapModal; root: FakeEl }> {
    const modal = new WorldMapModal(app, plugin as never, PROJECT);
    (modal as unknown as { app: App }).app = app;
    modal.onOpen();
    const root = asFake(modal.contentEl);
    await vi.waitFor(() => {
        expect(root.allText()).toContain(waitFor);
    }, { timeout: 1000 });
    return { modal, root };
}

function buttonByText(root: FakeEl, text: string): FakeEl | undefined {
    return root.querySelectorAll<FakeEl>('button').find((b) => b.textContent === text);
}

function seedStandard(): Seed[] {
    return [
        {
            file: `${LOC_DIR}/00_青霄宗.md`,
            body: '---\n名称: 青霄宗\n---\n\n[[李四]] [[关联人物]] [[青霄宗]]',
            frontmatter: {
                名称: '青霄宗',
                重要程度: '核心',
                描述: '山门立于云海之上',
                地图图片: 'https://cdn.example.com/map.png',
            },
        },
        {
            file: `${LOC_DIR}/01_剑阁.md`,
            body: '---\n名称: 剑阁\n---\n',
            frontmatter: {
                名称: '剑阁',
                类型: '宗门',
                '所在世界/区域': '[[青霄宗]]',
                地理特征: '万剑林立',
            },
        },
        {
            file: `${LOC_DIR}/02_荒原.md`,
            body: '---\n名称: 荒原\n---\n',
            frontmatter: {
                名称: '荒原',
                '所在世界/区域': '不存在的地方',
            },
        },
    ];
}

function seedLedger(app: App): void {
    // adapter 的 store 与 vault 共享；直接写账本路径
    void (app.vault as unknown as { write: (path: string, content: string) => Promise<void> })
        .write(pjSceneVisitLedgerFile(PROJECT), JSON.stringify({
        version: 1,
        records: [
            { chapter: 3, chapterName: '第3章', location: '剑阁', source: 'distill', status: 'visited', characters: ['李四'] },
            { chapter: 5, chapterName: '第5章', location: '剑阁', source: 'outline', status: 'planned' },
            { chapter: 2, chapterName: '第2章', location: '青霄宗', source: 'distill', status: 'visited', characters: ['张三'] },
        ],
    }));
}

beforeEach(() => {
    stubDocument();
    mocks.sync.mockClear();
    mocks.saveImage.mockClear();
    mocks.clearImage.mockClear();
    mocks.generateImage.mockClear();
    mocks.generatorCtor.mockClear();
    mocks.generatorOpen.mockClear();
    (globalThis as unknown as Record<string, unknown>).createSvg = (tag: string) => new FakeEl(tag);
    (globalThis as unknown as Record<string, unknown>).DOMPoint = class {
        constructor(public x: number, public y: number) {}
        matrixTransform(): { x: number; y: number } {
            return { x: this.x, y: this.y };
        }
    };
});

describe('WorldMapModal 只读模式', () => {
    it('不同步大纲计划；无地点时只展示空态与生成入口', async () => {
        const { app } = makeApp([]);
        const plugin = makePlugin(true);
        const { root } = await open(app, plugin, t('worldMap.noLocations'));

        expect(mocks.sync).not.toHaveBeenCalled();
        expect(root.allText()).toContain(t('worldMap.noLocations'));
        expect(plugin._pendingEntityProject).toBeNull();

        buttonByText(root, t('worldMap.generate'))!.dispatch('click');
        expect(plugin._pendingEntityProject).toBeNull();
        expect(mocks.generatorCtor).not.toHaveBeenCalled();
    });

    it('有地点时也拦截生成地点入口', async () => {
        const { app } = makeApp(seedStandard());
        const plugin = makePlugin(true);
        const { root } = await open(app, plugin);

        buttonByText(root, t('worldMap.generate'))!.dispatch('click');
        expect(plugin._pendingEntityProject).toBeNull();
        expect(mocks.generatorCtor).not.toHaveBeenCalled();
    });

    it('拦截选图/移除/AI 生图三个写操作', async () => {
        const { app } = makeApp(seedStandard());
        const plugin = makePlugin(true);
        const { root } = await open(app, plugin);

        buttonByText(root, t('worldMap.setImage'))!.dispatch('click');
        buttonByText(root, t('worldMap.removeImage'))!.dispatch('click');
        buttonByText(root, t('worldMap.aiImage'))!.dispatch('click');
        await Promise.resolve();

        expect(mocks.saveImage).not.toHaveBeenCalled();
        expect(mocks.clearImage).not.toHaveBeenCalled();
        expect(mocks.generateImage).not.toHaveBeenCalled();
        // 仍展示远程地图图片
        expect(root.querySelectorAll<FakeEl>('img')).toHaveLength(1);
    });
});

describe('WorldMapModal 树视图与到访', () => {
    it('同步计划到访；层级/别名父节点/到访徽标正确', async () => {
        const { app } = makeApp(seedStandard());
        seedLedger(app);
        const plugin = makePlugin(false);
        const { root } = await open(app, plugin);

        expect(mocks.sync).toHaveBeenCalledTimes(1);
        const text = root.allText();
        expect(text).toContain(t('worldMap.heading'));
        expect(text).toContain('青霄宗');
        expect(text).toContain('剑阁');
        expect(text).toContain('荒原');
        expect(text).toContain(t('worldMap.visitBadge', { count: '1' }));
        expect(text).toContain(t('worldMap.planBadge', { count: '1' }));
        expect(root.findAll('nw-world-map-node')).toHaveLength(3);
        // 剑阁挂在青霄宗下（深度 1 的节点）
        expect(root.findAll('nw-world-map-children').length).toBeGreaterThanOrEqual(1);
    });

    it('详情展示到访章节、在场人物与关联要素', async () => {
        const { app } = makeApp(seedStandard());
        seedLedger(app);
        const { root } = await open(app, makePlugin(false));

        const detail = root.findAll('nw-world-map-detail')[0];
        expect(detail.allText()).toContain('青霄宗');
        expect(detail.allText()).toContain('第2章');
        expect(detail.allText()).toContain('张三');
        expect(detail.allText()).toContain(t('worldMap.fieldRelated'));
        expect(detail.allText()).toContain('李四');
        expect(detail.allText()).not.toContain('关联人物');

        const nodes = root.findAll('nw-world-map-node');
        const sword = nodes.find((n) => n.getAttribute('data-name') === '剑阁')!;
        sword.dispatch('click');
        expect(detail.allText()).toContain('第3章');
        expect(detail.allText()).toContain('第5章');
        expect(detail.allText()).toContain('李四');
        expect(sword.classList.contains('is-selected')).toBe(true);
    });

    it('键盘 Enter 选中节点', async () => {
        const { app } = makeApp(seedStandard());
        const { root } = await open(app, makePlugin(false));
        const nodes = root.findAll('nw-world-map-node');
        const wasteland = nodes.find((n) => n.getAttribute('data-name') === '荒原')!;
        wasteland.dispatch('keydown', { key: 'Enter' });
        expect(wasteland.classList.contains('is-selected')).toBe(true);
        expect(root.findAll('nw-world-map-detail')[0].allText()).toContain('荒原');
    });

    it('无 frontmatter 的卡片跳过；同名（大小写）去重', async () => {
        const seeds: Seed[] = [
            { file: `${LOC_DIR}/00_同名.md`, body: '', frontmatter: { 名称: '同名' } },
            { file: `${LOC_DIR}/01_同名副本.md`, body: '', frontmatter: { 名称: '同名' } },
            { file: `${LOC_DIR}/02_坏卡.md`, body: '' },
        ];
        const { app } = makeApp(seeds);
        const { root } = await open(app, makePlugin(false));
        expect(root.findAll('nw-world-map-node')).toHaveLength(1);
    });

    it('单卡正文读取失败仍用 frontmatter 渲染', async () => {
        const { app } = makeApp(seedStandard());
        const original = app.vault.cachedRead;
        app.vault.cachedRead = vi.fn(async (file: TFile) => {
            if (file.path.includes('青霄宗')) throw new Error('read boom');
            return original.call(app.vault, file);
        }) as never;
        const { root } = await open(app, makePlugin(false));
        expect(root.allText()).toContain('青霄宗');
    });

    it('账本读取失败降级为空账本，地图仍可用', async () => {
        const { app } = makeApp(seedStandard());
        seedLedger(app);
        app.vault.adapter.read = vi.fn(async () => { throw new Error('ledger boom'); }) as never;
        const { root } = await open(app, makePlugin(false));
        expect(root.allText()).toContain('青霄宗');
        expect(root.allText()).toContain(t('worldMap.fieldVisited'));
    });
});

describe('WorldMapModal 非只读写入口与图片', () => {
    it('生成地点：预选当前项目并打开既有生成弹窗', async () => {
        const { app } = makeApp([]);
        const plugin = makePlugin(false);
        const { root } = await open(app, plugin, t('worldMap.noLocations'));

        buttonByText(root, t('worldMap.generate'))!.dispatch('click');
        expect(plugin._pendingEntityProject).toBe(PROJECT);
        expect(mocks.generatorCtor).toHaveBeenCalledTimes(1);
        expect(mocks.generatorOpen).toHaveBeenCalledTimes(1);
    });

    it('打开地点卡：调用工作区打开并关闭弹窗', async () => {
        const { app } = makeApp(seedStandard());
        const { modal, root } = await open(app, makePlugin(false));
        const close = vi.spyOn(modal, 'close').mockImplementation(() => {});
        const openFile = vi.fn(async () => undefined);
        (app.workspace as unknown as { getLeaf: () => { openFile: typeof openFile } }).getLeaf = () => ({ openFile });

        buttonByText(root, t('worldMap.openCard'))!.dispatch('click');
        expect(openFile).toHaveBeenCalledTimes(1);
        expect(close).toHaveBeenCalled();
    });

    it('远程图片加载失败回退为缺失提示', async () => {
        const { app } = makeApp(seedStandard());
        const { root } = await open(app, makePlugin(false));
        const img = root.querySelectorAll<FakeEl>('img')[0];
        expect(img.getAttribute('src')).toBe('https://cdn.example.com/map.png');
        img.dispatch('error');
        expect(root.findAll('nw-world-map-detail')[0].allText()).toContain(t('worldMap.imageMissing'));
    });

    it('本地图片走 adapter.getResourcePath；无图显示占位', async () => {
        const seeds = seedStandard();
        seeds[1].frontmatter = { ...seeds[1].frontmatter, 地图图片: '01-世界架构/地点/附件/剑阁.png' };
        const { app } = makeApp(seeds);
        const { root } = await open(app, makePlugin(false));
        const nodes = root.findAll('nw-world-map-node');
        nodes.find((n) => n.getAttribute('data-name') === '剑阁')!.dispatch('click');
        expect(root.querySelectorAll<FakeEl>('img').map((i) => i.getAttribute('src'))).toContain('app://01-世界架构/地点/附件/剑阁.png');

        nodes.find((n) => n.getAttribute('data-name') === '荒原')!.dispatch('click');
        expect(root.findAll('nw-world-map-detail')[0].allText()).toContain(t('worldMap.noImage'));
    });

    it('移除图片：调用服务并刷新详情', async () => {
        const { app } = makeApp(seedStandard());
        const { root } = await open(app, makePlugin(false));
        buttonByText(root, t('worldMap.removeImage'))!.dispatch('click');
        await vi.waitFor(() => expect(mocks.clearImage).toHaveBeenCalledTimes(1));
    });

    it('AI 生图未配置模型时提示，不调用生图服务', async () => {
        const { app } = makeApp(seedStandard());
        const { root } = await open(app, makePlugin(false));
        buttonByText(root, t('worldMap.aiImage'))!.dispatch('click');
        await Promise.resolve();
        expect(mocks.generateImage).not.toHaveBeenCalled();
        expect(mocks.saveImage).not.toHaveBeenCalled();
    });

    it('AI 生图成功：生成→保存→刷新图片', async () => {
        const { app } = makeApp(seedStandard());
        const plugin = makePlugin(false);
        plugin.settings.imageGenerationModel = 'img-model';
        plugin.settings.imageGenerationProviderId = 'p1';
        const { root } = await open(app, plugin);
        buttonByText(root, t('worldMap.aiImage'))!.dispatch('click');
        await vi.waitFor(() => expect(mocks.generateImage).toHaveBeenCalledTimes(1));
        await vi.waitFor(() => expect(mocks.saveImage).toHaveBeenCalledTimes(1));
        expect(mocks.saveImage.mock.calls[0][4]).toBe('png');
        await vi.waitFor(() => expect(root.querySelectorAll<FakeEl>('img').map((i) => i.getAttribute('src')))
            .toContain('app://01-世界架构/地点/附件/图.png'));
    });

    it('AI 生图失败：恢复按钮文案并提示', async () => {
        const { app } = makeApp(seedStandard());
        const plugin = makePlugin(false);
        plugin.settings.imageGenerationModel = 'img-model';
        mocks.generateImage.mockRejectedValueOnce(new Error('quota'));
        const { root } = await open(app, plugin);
        const ai = buttonByText(root, t('worldMap.aiImage'))!;
        ai.dispatch('click');
        await vi.waitFor(() => expect(mocks.generateImage).toHaveBeenCalledTimes(1));
        await vi.waitFor(() => expect(ai.textContent).toBe(t('worldMap.aiImage')));
        expect(ai.getAttribute('disabled')).toBeNull();
    });
});

describe('WorldMapModal 网络布局', () => {
    it('切换网络布局：渲染 SVG 节点/连线，缩放与滚轮改变视口', async () => {
        const { app } = makeApp(seedStandard());
        const { root } = await open(app, makePlugin(false));

        buttonByText(root, t('worldMap.layoutNetwork'))!.dispatch('click');
        expect(root.findAll('nw-world-map-graph')).toHaveLength(1);
        const svg = root.findAll('nw-world-map-svg')[0];
        const before = svg.getAttribute('viewBox');
        expect(root.findAll('nw-world-map-graph-node')).toHaveLength(3);
        expect(root.findAll('nw-world-map-edge').length).toBeGreaterThanOrEqual(1);

        const zoomIn = root.querySelectorAll<FakeEl>('button').find((b) => b.getAttribute('aria-label') === t('worldMap.zoomIn'))!;
        zoomIn.dispatch('click');
        const afterZoom = root.findAll('nw-world-map-svg')[0].getAttribute('viewBox');
        expect(afterZoom).not.toBe(before);

        root.findAll('nw-world-map-svg')[0].dispatch('wheel', { deltaY: 120, preventDefault: () => undefined });
        const afterWheel = root.findAll('nw-world-map-svg')[0].getAttribute('viewBox');
        expect(afterWheel).not.toBe(afterZoom);

        buttonByText(root, t('worldMap.zoomReset'))!.dispatch('click');
        const zoomOut = root.querySelectorAll<FakeEl>('button').find((b) => b.getAttribute('aria-label') === t('worldMap.zoomOut'))!;
        zoomOut.dispatch('click');
        expect(root.findAll('nw-world-map-svg')).toHaveLength(1);
    });

    it('网络节点支持键盘选中与拖动', async () => {
        const { app } = makeApp(seedStandard());
        const { root } = await open(app, makePlugin(false));
        buttonByText(root, t('worldMap.layoutNetwork'))!.dispatch('click');

        const group = root.findAll('nw-world-map-graph-node').find((g) => g.getAttribute('data-name') === '剑阁')!;
        group.dispatch('keydown', { key: 'Enter' });
        expect(root.findAll('nw-world-map-detail')[0].allText()).toContain('剑阁');

        const svg = root.findAll('nw-world-map-svg')[0];
        (svg as unknown as { getScreenCTM: () => null }).getScreenCTM = () => null;
        (group as unknown as { setPointerCapture: (id: number) => void }).setPointerCapture = vi.fn();
        (group as unknown as { releasePointerCapture: (id: number) => void }).releasePointerCapture = vi.fn();
        (group as unknown as { hasPointerCapture: (id: number) => boolean }).hasPointerCapture = () => true;
        group.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 10, clientY: 10, preventDefault: () => undefined, stopPropagation: () => undefined });
        group.dispatch('pointermove', { clientX: 30, clientY: 40 });
        group.dispatch('pointerup', {});
        expect(root.findAll('nw-world-map-graph-node')).toHaveLength(3);
    });

    it('切回层级布局', async () => {
        const { app } = makeApp(seedStandard());
        const { root } = await open(app, makePlugin(false));
        buttonByText(root, t('worldMap.layoutNetwork'))!.dispatch('click');
        buttonByText(root, t('worldMap.layoutTree'))!.dispatch('click');
        expect(root.findAll('nw-world-map-tree')).toHaveLength(1);
    });
});

describe('WorldMapModal 基础契约', () => {
    it('打开时使用居中弹窗并设置标题', async () => {
        const { app } = makeApp([]);
        const modal = new WorldMapModal(app, makePlugin(true) as never, PROJECT);
        (modal as unknown as { app: App }).app = app;
        modal.onOpen();
        // 2026-12-02：全部弹窗改回居中，不再用右侧抽屉（大档类名见 E2E 几何断言）
        expect(modal.modalEl.className).toContain('nw-scope');
        expect(modal.modalEl.className).not.toContain('nw-side-drawer');
        expect(modal.titleEl.textContent).toBe(t('worldMap.title'));
        await vi.waitFor(() => expect(asFake(modal.contentEl).allText()).toContain(t('worldMap.noLocations')));
    });

    it('关闭后迟到的加载结果不再写入内容', async () => {
        let releaseSync!: () => void;
        const syncGate = new Promise<undefined>((resolve) => { releaseSync = () => resolve(undefined); });
        mocks.sync.mockImplementationOnce(() => syncGate);
        const { app } = makeApp([]);
        const modal = new WorldMapModal(app, makePlugin(false) as never, PROJECT);
        (modal as unknown as { app: App }).app = app;
        modal.onOpen();
        const root = asFake(modal.contentEl);
        modal.onClose();
        releaseSync();
        await syncGate;
        await Promise.resolve();
        expect(root.children).toHaveLength(0);
    });

    it('关闭时清空内容', async () => {
        const { app } = makeApp([]);
        const modal = new WorldMapModal(app, makePlugin(true) as never, PROJECT);
        modal.onOpen();
        await vi.waitFor(() => expect(asFake(modal.contentEl).children.length).toBeGreaterThan(0));
        modal.onClose();
        expect(asFake(modal.contentEl).children).toHaveLength(0);
    });
});
