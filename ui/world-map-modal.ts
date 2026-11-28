/**
 * world-map-modal.ts — 世界地图（地点层级 + 到访 + 生成入口）
 *
 * 对齐云笔「故事地图」的消费链：
 * - 地点卡按 `所在世界/区域` 组成层级树（世界 → 区域 → 城市 → 地点）
 * - 显示主角实际到访章（来自 SC 蒸馏的 `场景到访.json`）
 * - 选中地点可打开地点卡，或直接进入 AI 生成地点
 *
 * 只读展示；生成走既有 GenerateLocationModal（不另造写入口）。
 */
import { App, Modal, TFile } from 'obsidian';
import type NovelWriterPlugin from '@/main';
import { listEntityFiles } from '@/shared/entity-reader';
import { LOCATION_FIELD_KEYS } from '@/shared/frontmatter-schema';
import { pjSceneVisitLedgerFile } from '@/shared/paths';
import { parseSceneVisitLedger, visitsByLocation } from '@/shared/scene-visits';
import { ObsidianFileSystem } from '@/shared/file-system-port';
import { GenerateLocationModal } from './generate-location-modal';
import { t } from '@/i18n';

interface MapNode {
    name: string;
    path: string;
    type: string;
    region: string;
    importance: string;
    description: string;
    visitedChapters: number[];
    plannedChapters: number[];
    children: MapNode[];
}

/**
 * 世界地图弹窗。
 */
export class WorldMapModal extends Modal {
    private readonly plugin: NovelWriterPlugin;
    private readonly project: string;
    private bodyEl: HTMLElement | null = null;
    private detailEl: HTMLElement | null = null;
    private selectedName = '';

    /**
     * @param app - Obsidian 应用
     * @param plugin - 插件实例
     * @param project - 项目路径
     */
    constructor(app: App, plugin: NovelWriterPlugin, project: string) {
        super(app);
        this.plugin = plugin;
        this.project = project;
    }

    /** 打开时加载。 */
    onOpen(): void {
        this.modalEl.addClass('nw-scope', 'nw-modal');
        this.titleEl.setText(t('worldMap.title'));
        this.contentEl.empty();
        this.contentEl.addClass('nw-world-map');
        this.bodyEl = this.contentEl.createDiv({ cls: 'nw-world-map-body' });
        void this.load();
    }

    /** 关闭时清空。 */
    onClose(): void {
        this.contentEl.empty();
    }

    private async load(): Promise<void> {
        if (!this.bodyEl) return;
        this.bodyEl.empty();
        const files = listEntityFiles(this.app, this.project, 'locations');
        if (files.length === 0) {
            this.bodyEl.createEl('p', { cls: 'nw-world-map-empty', text: t('worldMap.noLocations') });
            const generate = this.bodyEl.createEl('button', { cls: 'nw-btn nw-btn-primary', text: t('worldMap.generate') });
            generate.addEventListener('click', () => this.openGenerator());
            return;
        }
        const { roots, visitedCount } = this.buildTree(files);
        this.renderShell(roots.length, files.length, visitedCount);
        const tree = this.bodyEl.createDiv({ cls: 'nw-world-map-tree' });
        for (const root of roots) this.renderNode(tree, root, 0);
    }

    /** 读地点卡 + 到访账本，构建层级树。 */
    private buildTree(files: TFile[]): { roots: MapNode[]; visitedCount: number } {
        const nodes = new Map<string, MapNode>();
        for (const file of files) {
            const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
            if (!fm) continue;
            const name = String(fm[LOCATION_FIELD_KEYS.名称] || fm[LOCATION_FIELD_KEYS.姓名] || file.basename).trim();
            if (!name) continue;
            nodes.set(name.toLowerCase(), {
                name,
                path: file.path,
                type: String(fm[LOCATION_FIELD_KEYS.类型] || ''),
                region: normalizeRegion(String(fm[LOCATION_FIELD_KEYS.所在区域] || '')),
                importance: String(fm[LOCATION_FIELD_KEYS.重要程度] || ''),
                description: String(fm[LOCATION_FIELD_KEYS.描述] || ''),
                visitedChapters: [],
                plannedChapters: [],
                children: [],
            });
        }
        // 到访账本（异步读失败不影响树）
        void this.loadVisits(nodes);

        const roots: MapNode[] = [];
        for (const node of nodes.values()) {
            const parent = node.region ? nodes.get(node.region.toLowerCase()) : undefined;
            if (parent && parent !== node) parent.children.push(node);
            else roots.push(node);
        }
        for (const node of nodes.values()) {
            node.children.sort((a, b) => a.name.localeCompare(b.name));
        }
        roots.sort((a, b) => a.name.localeCompare(b.name));
        const visitedCount = [...nodes.values()].filter((node) => node.visitedChapters.length > 0).length;
        return { roots, visitedCount };
    }

    /** 异步补到访数据并刷新树 */
    private async loadVisits(nodes: Map<string, MapNode>): Promise<void> {
        try {
            const fs = new ObsidianFileSystem(this.app);
            const path = pjSceneVisitLedgerFile(this.project);
            if (!(await fs.exists(path))) return;
            const ledger = parseSceneVisitLedger(await fs.read(path));
            const byLocation = visitsByLocation(ledger);
            let changed = false;
            for (const [name, node] of nodes) {
                const visits = byLocation.get(name) ?? byLocation.get(node.name);
                if (!visits) continue;
                node.visitedChapters = visits.visited;
                node.plannedChapters = visits.planned;
                changed = true;
            }
            if (changed && this.bodyEl) {
                this.bodyEl.empty();
                this.renderShell(0, nodes.size, [...nodes.values()].filter((node) => node.visitedChapters.length > 0).length);
                const tree = this.bodyEl.createDiv({ cls: 'nw-world-map-tree' });
                for (const node of nodes.values()) {
                    if (!node.region || !nodes.has(node.region.toLowerCase())) this.renderNode(tree, node, 0);
                }
            }
        } catch { // silent-ok: 到访账本是展示增强，读不到只显示层级
        }
    }

    /** 顶栏与详情容器 */
    private renderShell(_rootCount: number, total: number, visited: number): void {
        if (!this.bodyEl) return;
        const head = this.bodyEl.createDiv({ cls: 'nw-world-map-head' });
        head.createEl('h3', { text: t('worldMap.heading') });
        head.createSpan({
            cls: 'nw-world-map-meta',
            text: t('worldMap.meta', { total: String(total), visited: String(visited) }),
        });
        const generate = head.createEl('button', { cls: 'nw-btn nw-btn-primary', text: t('worldMap.generate') });
        generate.addEventListener('click', () => this.openGenerator());
        const refresh = head.createEl('button', { cls: 'nw-btn nw-btn-secondary', text: t('worldMap.refresh') });
        refresh.addEventListener('click', () => { void this.load(); });

        const content = this.bodyEl.createDiv({ cls: 'nw-world-map-content' });
        this.detailEl = content.createDiv({ cls: 'nw-world-map-detail' });
        this.detailEl.setText(t('worldMap.selectHint'));
    }

    /** 递归渲染层级树 */
    private renderNode(host: HTMLElement, node: MapNode, depth: number): void {
        const row = host.createDiv({ cls: `nw-world-map-node${depth === 0 ? ' is-root' : ''}` });
        row.dataset.name = node.name;
        const head = row.createDiv({ cls: 'nw-world-map-node-head' });
        head.createSpan({ cls: 'nw-world-map-node-icon', text: depth === 0 ? '🌍' : node.type ? '📍' : '•' });
        head.createSpan({ cls: 'nw-world-map-node-name', text: node.name });
        if (node.type) head.createSpan({ cls: 'nw-world-map-node-type', text: node.type });
        if (node.visitedChapters.length > 0) {
            head.createSpan({
                cls: 'nw-world-map-node-visits',
                text: t('worldMap.visitBadge', { count: String(node.visitedChapters.length) }),
            });
        }
        row.addEventListener('click', (event) => {
            event.stopPropagation();
            this.select(node);
        });
        if (node.children.length > 0) {
            const children = row.createDiv({ cls: 'nw-world-map-children' });
            for (const child of node.children) this.renderNode(children, child, depth + 1);
        }
    }

    /** 选中节点的详情 */
    private select(node: MapNode): void {
        this.selectedName = node.name;
        for (const el of this.contentEl.querySelectorAll('.nw-world-map-node')) {
            const row = el as HTMLElement;
            row.removeClass('is-selected');
            if (row.dataset.name === node.name) row.addClass('is-selected');
        }
        if (!this.detailEl) return;
        this.detailEl.empty();
        this.detailEl.createEl('h4', { text: node.name });
        const field = (label: string, value: string): void => {
            if (!value) return;
            const row = this.detailEl!.createDiv({ cls: 'nw-world-map-field' });
            row.createSpan({ cls: 'nw-world-map-field-label', text: label });
            row.createSpan({ cls: 'nw-world-map-field-value', text: value });
        };
        field(t('worldMap.fieldType'), node.type);
        field(t('worldMap.fieldRegion'), node.region);
        field(t('worldMap.fieldImportance'), node.importance);
        field(t('worldMap.fieldDescription'), node.description);
        field(
            t('worldMap.fieldVisited'),
            node.visitedChapters.length > 0
                ? node.visitedChapters.map((n) => t('worldMap.chapterShort', { n: String(n) })).join('、')
                : t('worldMap.none'),
        );
        field(
            t('worldMap.fieldPlanned'),
            node.plannedChapters.length > 0
                ? node.plannedChapters.map((n) => t('worldMap.chapterShort', { n: String(n) })).join('、')
                : t('worldMap.none'),
        );
        const open = this.detailEl.createEl('button', { cls: 'nw-btn nw-btn-secondary', text: t('worldMap.openCard') });
        open.addEventListener('click', () => {
            const file = this.app.vault.getAbstractFileByPath(node.path);
            if (file instanceof TFile) {
                void this.app.workspace.getLeaf(false).openFile(file);
                this.close();
            }
        });
    }

    /** 打开既有生成地点弹窗（不另造写入口） */
    private openGenerator(): void {
        new GenerateLocationModal(this.app, this.plugin).open();
    }
}

/** `[[区域]]` / `区域` → 区域名 */
function normalizeRegion(value: string): string {
    const match = value.match(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/);
    return (match ? match[1] : value).trim();
}

