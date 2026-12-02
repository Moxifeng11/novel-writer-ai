/**
 * world-map-modal.ts — 世界地图（地点层级/网络 + 到访 + 相关要素）
 *
 * 对齐云笔「故事地图」的消费链：
 * - 地点卡按 `所在世界/区域` 组成层级树，也可切换为网络布局
 * - 两种到访：大纲 `outline/已规划` + 蒸馏 `distill/已来过`
 * - 详情展示到访章节、在场人物、关联要素与地图图片
 * - 选中地点可打开地点卡，或直接进入 AI 生成地点
 *
 * 只读展示；生成走既有 GenerateLocationModal（不另造写入口）。
 */
import { App, Modal, Notice, TFile } from 'obsidian';
import type NovelWriterPlugin from '@/main';
import { listEntityFiles } from '@/shared/entity-reader';
import { ENTITY_LINK_PLACEHOLDERS } from '@/shared/entity-templates';
import { LOCATION_FIELD_KEYS } from '@/shared/frontmatter-schema';
import { pjSceneVisitLedgerFile, pjWorldview } from '@/shared/paths';
import { buildMapImagePrompt } from '@/shared/map-image-prompt';
import {
    parseSceneVisitLedger,
    visitsByLocation,
    type SceneVisitLedger,
} from '@/shared/scene-visits';
import { ObsidianFileSystem } from '@/shared/file-system-port';
import { createLogger } from '@/shared/logger';
import { syncOutlineSceneVisits } from '@/engine/scene-visit-sync';
import { clearLocationImage, saveLocationImage } from '@/engine/location-image-service';
import { generateImage } from '@/engine/image-generation-service';
import { GenerateLocationModal } from './generate-location-modal';
import { prepareSideDrawer } from '@/ui/components/side-drawer';
import { layoutMapGraph, MAP_GRAPH_HEIGHT, MAP_GRAPH_WIDTH, type MapGraphNodeInput } from './world-map-layout';
import { isReadOnlyBlocked } from '@/shared/read-only-guard';
import { t } from '@/i18n';

const log = createLogger('WorldMapModal');

/** 图片字段（地点卡 frontmatter；与渲染同源） */
const MAP_IMAGE_FIELD = LOCATION_FIELD_KEYS.地图图片;

interface MapNode {
    name: string;
    path: string;
    type: string;
    region: string;
    importance: string;
    description: string;
    geography: string;
    residents: string;
    aliases: string[];
    image: string;
    related: string[];
    visitCharacters: string[];
    visitedChapters: number[];
    plannedChapters: number[];
    children: MapNode[];
    parentName: string | null;
}

type LayoutMode = 'tree' | 'network';

/**
 * 世界地图弹窗。
 */
export class WorldMapModal extends Modal {
    private readonly plugin: NovelWriterPlugin;
    private readonly project: string;
    private bodyEl: HTMLElement | null = null;
    private viewEl: HTMLElement | null = null;
    private detailEl: HTMLElement | null = null;
    private nodes = new Map<string, MapNode>();
    private selectedName = '';
    private layoutMode: LayoutMode = 'tree';
    private zoom = 1;
    /** 加载代际：关闭后迟到结果丢弃，避免写入已分离的 DOM */
    private loadSeq = 0;
    /** 网络图节点拖动偏移（布局坐标系；切换布局/缩放时保留） */
    private networkOffsets = new Map<string, { x: number; y: number }>();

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
        if (!prepareSideDrawer(this, true)) {
            new Notice(t('sideDrawer.finishCurrent'));
            this.close();
            return;
        }
        this.titleEl.setText(t('worldMap.title'));
        this.contentEl.empty();
        this.contentEl.addClass('nw-world-map');
        this.bodyEl = this.contentEl.createDiv({ cls: 'nw-world-map-body' });
        void this.load();
    }

    /** 关闭时清空。 */
    onClose(): void {
        this.loadSeq += 1;
        this.bodyEl = null;
        this.viewEl = null;
        this.detailEl = null;
        this.contentEl.empty();
    }

    /** 加载：先同步大纲计划到访，再建树/读账本/渲染。 */
    private async load(): Promise<void> {
        const bodyEl = this.bodyEl;
        if (!bodyEl) return;
        const seq = ++this.loadSeq;
        bodyEl.empty();
        bodyEl.createEl('p', { cls: 'nw-world-map-empty', text: t('worldMap.syncing') });
        const fs = new ObsidianFileSystem(this.app);
        if (!isReadOnlyBlocked(this.plugin.settings, 'write-setting')) {
            try {
                await syncOutlineSceneVisits(this.app, fs, this.project);
            } catch (e) { // silent-ok: 计划到访同步失败仍可看已有层级/实际到访
                log.warn('[WorldMap] failed to sync outline planned visits:', e instanceof Error ? e.message : String(e));
            }
        }
        if (seq !== this.loadSeq || bodyEl !== this.bodyEl) return;
        bodyEl.empty();
        const files = listEntityFiles(this.app, this.project, 'locations');
        if (files.length === 0) {
            bodyEl.createEl('p', { cls: 'nw-world-map-empty', text: t('worldMap.noLocations') });
            const generate = bodyEl.createEl('button', { cls: 'nw-btn nw-btn-primary', text: t('worldMap.generate') });
            generate.addEventListener('click', () => this.openGenerator());
            return;
        }
        const nodes = await this.buildNodes(files);
        const ledger = await this.readLedger(fs);
        if (seq !== this.loadSeq || bodyEl !== this.bodyEl) return;
        this.nodes = nodes;
        this.applyVisits(this.nodes, ledger);
        this.renderShell();
    }

    /** 读地点卡 + 正文链接，构建节点（异步读取用于「关联要素」）。 */
    private async buildNodes(files: TFile[]): Promise<Map<string, MapNode>> {
        const nodes = new Map<string, MapNode>();
        const contents = await Promise.all(files.map(async (file) => {
            try {
                return await this.app.vault.cachedRead(file);
            } catch (e) { // silent-ok: 单卡正文读失败仍用 frontmatter 展示
                log.warn('[WorldMap] failed to read location body:', file.path, e instanceof Error ? e.message : String(e));
                return '';
            }
        }));
        files.forEach((file, index) => {
            const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
            if (!fm) return;
            const name = String(fm[LOCATION_FIELD_KEYS.名称] || fm[LOCATION_FIELD_KEYS.姓名] || file.basename).trim();
            if (!name) return;
            const key = name.toLowerCase();
            if (nodes.has(key)) return;
            const region = normalizeRegion(String(fm[LOCATION_FIELD_KEYS.所在区域] || ''));
            nodes.set(key, {
                name,
                path: file.path,
                type: String(fm[LOCATION_FIELD_KEYS.类型] || ''),
                region,
                importance: String(fm[LOCATION_FIELD_KEYS.重要程度] || ''),
                description: String(fm[LOCATION_FIELD_KEYS.描述] || ''),
                geography: String(fm[LOCATION_FIELD_KEYS.地理特征] || ''),
                residents: String(fm[LOCATION_FIELD_KEYS.主要居民势力] || ''),
                aliases: splitList(String(fm[LOCATION_FIELD_KEYS.别称] || '')),
                image: String(fm[MAP_IMAGE_FIELD] || ''),
                related: extractRelatedLinks(contents[index], name),
                visitCharacters: [],
                visitedChapters: [],
                plannedChapters: [],
                children: [],
                parentName: null,
            });
        });
        // 别名索引：`所在区域` 可能用别称引用父地点
        const aliasToName = new Map<string, string>();
        for (const node of nodes.values()) {
            aliasToName.set(node.name.toLowerCase(), node.name);
            for (const alias of node.aliases) aliasToName.set(alias.toLowerCase(), node.name);
        }
        for (const node of nodes.values()) {
            if (!node.region) continue;
            const parentName = aliasToName.get(node.region.toLowerCase());
            if (!parentName || parentName === node.name) continue;
            const parent = nodes.get(parentName.toLowerCase());
            if (!parent) continue;
            node.parentName = parent.name;
            parent.children.push(node);
        }
        for (const node of nodes.values()) node.children.sort((a, b) => a.name.localeCompare(b.name));
        return nodes;
    }

    /** 读到访账本（坏文件/不存在按空）。 */
    private async readLedger(fs: ObsidianFileSystem): Promise<SceneVisitLedger> {
        try {
            const path = pjSceneVisitLedgerFile(this.project);
            if (await fs.exists(path)) return parseSceneVisitLedger(await fs.read(path));
        } catch (e) { // silent-ok: 账本读失败只影响到访徽标
            log.warn('[WorldMap] failed to read visit ledger:', e instanceof Error ? e.message : String(e));
        }
        return parseSceneVisitLedger(null);
    }

    /** 把账本按地点（含别名）并入节点。 */
    private applyVisits(nodes: Map<string, MapNode>, ledger: SceneVisitLedger): void {
        const byLocation = visitsByLocation(ledger);
        const characters = new Map<string, string[]>();
        for (const record of ledger.records) {
            const list = characters.get(record.location) ?? [];
            for (const name of record.characters ?? []) {
                if (!list.includes(name)) list.push(name);
            }
            characters.set(record.location, list);
        }
        for (const node of nodes.values()) {
            const names = [node.name, ...node.aliases];
            const visited = new Set<number>();
            const planned = new Set<number>();
            const cast = new Set<string>();
            for (const name of names) {
                const summary = byLocation.get(name);
                for (const chapter of summary?.visited ?? []) visited.add(chapter);
                for (const chapter of summary?.planned ?? []) planned.add(chapter);
                for (const person of characters.get(name) ?? []) cast.add(person);
            }
            node.visitedChapters = [...visited].sort((a, b) => a - b);
            node.plannedChapters = [...planned].sort((a, b) => a - b);
            node.visitCharacters = [...cast];
        }
    }

    /** 顶栏与视图/详情容器 */
    private renderShell(): void {
        if (!this.bodyEl) return;
        this.bodyEl.empty();
        const visited = [...this.nodes.values()].filter((node) => node.visitedChapters.length > 0).length;
        const planned = [...this.nodes.values()].filter((node) => node.plannedChapters.length > 0).length;
        const head = this.bodyEl.createDiv({ cls: 'nw-world-map-head' });
        head.createEl('h3', { text: t('worldMap.heading') });
        head.createSpan({
            cls: 'nw-world-map-meta',
            text: t('worldMap.meta', {
                total: String(this.nodes.size),
                visited: String(visited),
                planned: String(planned),
            }),
        });
        const layouts = head.createDiv({ cls: 'nw-world-map-layouts' });
        this.layoutButton(layouts, 'tree', t('worldMap.layoutTree'));
        this.layoutButton(layouts, 'network', t('worldMap.layoutNetwork'));
        const generate = head.createEl('button', { cls: 'nw-btn nw-btn-primary', text: t('worldMap.generate') });
        generate.addEventListener('click', () => this.openGenerator());
        const refresh = head.createEl('button', { cls: 'nw-btn nw-btn-secondary', text: t('worldMap.refresh') });
        refresh.addEventListener('click', () => { void this.load(); });

        const content = this.bodyEl.createDiv({ cls: 'nw-world-map-content' });
        this.viewEl = content.createDiv({ cls: 'nw-world-map-view' });
        this.detailEl = content.createDiv({ cls: 'nw-world-map-detail' });
        this.detailEl.setText(t('worldMap.selectHint'));
        this.renderView();
        const first = [...this.nodes.values()].find((node) => !node.parentName) ?? this.nodes.values().next().value;
        if (first) this.select(first);
    }

    /** 布局切换按钮 */
    private layoutButton(host: HTMLElement, mode: LayoutMode, label: string): void {
        const button = host.createEl('button', {
            cls: `nw-world-map-layout-btn${this.layoutMode === mode ? ' is-active' : ''}`,
            text: label,
        });
        button.addEventListener('click', () => {
            if (this.layoutMode === mode) return;
            this.layoutMode = mode;
            for (const el of host.querySelectorAll('.nw-world-map-layout-btn')) el.removeClass('is-active');
            button.addClass('is-active');
            this.renderView();
        });
    }

    /** 按当前布局渲染主视图 */
    private renderView(): void {
        if (!this.viewEl) return;
        this.viewEl.empty();
        if (this.layoutMode === 'network') {
            this.renderNetwork(this.viewEl);
            return;
        }
        const tree = this.viewEl.createDiv({ cls: 'nw-world-map-tree' });
        const roots = [...this.nodes.values()].filter((node) => !node.parentName);
        for (const root of roots) this.renderNode(tree, root, 0, new Set<string>());
    }

    /** 递归渲染层级树（环安全） */
    private renderNode(host: HTMLElement, node: MapNode, depth: number, seen: Set<string>): void {
        if (seen.has(node.name)) return;
        seen.add(node.name);
        const row = host.createDiv({ cls: `nw-world-map-node${depth === 0 ? ' is-root' : ''}` });
        row.dataset.name = node.name;
        row.tabIndex = 0;
        row.setAttribute('role', 'button');
        row.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            this.select(node);
        });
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
        if (node.plannedChapters.length > 0) {
            head.createSpan({
                cls: 'nw-world-map-node-planned',
                text: t('worldMap.planBadge', { count: String(node.plannedChapters.length) }),
            });
        }
        row.addEventListener('click', (event) => {
            event.stopPropagation();
            this.select(node);
        });
        if (node.children.length > 0) {
            const children = row.createDiv({ cls: 'nw-world-map-children' });
            for (const child of node.children) this.renderNode(children, child, depth + 1, new Set(seen));
        }
    }

    /** 网络布局（SVG 径向层级图；滚轮缩放 + 节点拖动） */
    private renderNetwork(host: HTMLElement): void {
        const inputs: MapGraphNodeInput[] = [...this.nodes.values()].map((node) => ({
            id: node.name,
            name: node.name,
            parentId: node.parentName,
        }));
        const layout = layoutMapGraph(inputs, MAP_GRAPH_WIDTH, MAP_GRAPH_HEIGHT);
        const wrapper = host.createDiv({ cls: 'nw-world-map-graph' });
        const bar = wrapper.createDiv({ cls: 'nw-world-map-graph-bar' });
        bar.createSpan({ cls: 'nw-world-map-graph-hint', text: t('worldMap.interactionHint') });
        const zoomOut = bar.createEl('button', { cls: 'nw-btn nw-btn-secondary', text: '−' });
        zoomOut.setAttribute('aria-label', t('worldMap.zoomOut'));
        zoomOut.addEventListener('click', () => { this.zoom = Math.max(0.5, this.zoom / 1.25); this.renderView(); });
        const reset = bar.createEl('button', { cls: 'nw-btn nw-btn-secondary', text: t('worldMap.zoomReset') });
        reset.addEventListener('click', () => { this.zoom = 1; this.renderView(); });
        const zoomIn = bar.createEl('button', { cls: 'nw-btn nw-btn-secondary', text: '+' });
        zoomIn.setAttribute('aria-label', t('worldMap.zoomIn'));
        zoomIn.addEventListener('click', () => { this.zoom = Math.min(3, this.zoom * 1.25); this.renderView(); });

        const svg = createSvg('svg');
        svg.addClass('nw-world-map-svg');
        const vw = MAP_GRAPH_WIDTH / this.zoom;
        const vh = MAP_GRAPH_HEIGHT / this.zoom;
        svg.setAttribute('viewBox', `${(MAP_GRAPH_WIDTH - vw) / 2} ${(MAP_GRAPH_HEIGHT - vh) / 2} ${vw} ${vh}`);
        svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
        wrapper.appendChild(svg);
        svg.addEventListener('wheel', (event) => {
            event.preventDefault();
            this.zoom = Math.min(3, Math.max(0.5, this.zoom * (event.deltaY > 0 ? 0.9 : 1.1)));
            this.renderView();
        }, { passive: false });

        const positions = new Map<string, { x: number; y: number }>();
        for (const point of layout.points) {
            const offset = this.networkOffsets.get(point.id) ?? { x: 0, y: 0 };
            positions.set(point.id, { x: point.x + offset.x, y: point.y + offset.y });
        }
        for (const edge of layout.edges) {
            const from = positions.get(edge.from);
            const to = positions.get(edge.to);
            if (!from || !to) continue;
            const line = createSvg('line');
            line.dataset.from = edge.from;
            line.dataset.to = edge.to;
            line.setAttribute('x1', String(from.x));
            line.setAttribute('y1', String(from.y));
            line.setAttribute('x2', String(to.x));
            line.setAttribute('y2', String(to.y));
            line.addClass('nw-world-map-edge');
            svg.appendChild(line);
        }
        for (const point of layout.points) {
            const node = this.nodes.get(point.id.toLowerCase());
            const position = positions.get(point.id);
            if (!node || !position) continue;
            const group = createSvg('g');
            group.addClass('nw-world-map-graph-node');
            group.dataset.name = node.name;
            group.setAttribute('tabindex', '0');
            group.setAttribute('role', 'button');
            group.addEventListener('keydown', (event) => {
                const key = event.key;
                if (key !== 'Enter' && key !== ' ') return;
                event.preventDefault();
                this.select(node);
            });
            const circle = createSvg('circle');
            circle.setAttribute('cx', String(position.x));
            circle.setAttribute('cy', String(position.y));
            circle.setAttribute('r', String(point.depth === 0 ? 12 : 7));
            if (node.visitedChapters.length > 0) group.addClass('is-visited');
            else if (node.plannedChapters.length > 0) group.addClass('is-planned');
            group.appendChild(circle);
            const label = createSvg('text');
            label.setAttribute('x', String(position.x));
            label.setAttribute('y', String(position.y + (point.depth === 0 ? 26 : 18)));
            label.setAttribute('text-anchor', 'middle');
            label.addClass('nw-world-map-graph-label');
            label.textContent = node.name;
            group.appendChild(label);
            group.addEventListener('click', () => this.select(node));
            this.attachNodeDrag(svg, group, node.name, positions);
            svg.appendChild(group);
        }
    }

    /** 节点拖动：移动节点本身与相关连线，偏移保留到本次弹窗生命周期 */
    private attachNodeDrag(
        svg: SVGSVGElement,
        group: SVGGElement,
        name: string,
        positions: Map<string, { x: number; y: number }>,
    ): void {
        group.addEventListener('pointerdown', (event) => {
            if (event.button !== 0) return;
            const base = positions.get(name);
            if (!base) return;
            event.preventDefault();
            event.stopPropagation();
            const start = clientToSvg(svg, event);
            const offset = this.networkOffsets.get(name) ?? { x: 0, y: 0 };
            const node = this.nodes.get(name.toLowerCase());
            if (node) this.select(node);
            group.setPointerCapture(event.pointerId);
            const move = (ev: PointerEvent): void => {
                const current = clientToSvg(svg, ev);
                const dx = current.x - start.x;
                const dy = current.y - start.y;
                const next = { x: base.x + dx, y: base.y + dy };
                positions.set(name, next);
                this.networkOffsets.set(name, { x: offset.x + dx, y: offset.y + dy });
                updateNetworkNodePosition(svg, name, positions);
            };
            let finished = false;
            const finish = (): void => {
                if (finished) return;
                finished = true;
                group.removeEventListener('pointermove', move);
                if (group.hasPointerCapture(event.pointerId)) group.releasePointerCapture(event.pointerId);
            };
            group.addEventListener('pointermove', move);
            group.addEventListener('pointerup', finish, { once: true });
            group.addEventListener('pointercancel', finish, { once: true });
        });
    }

    /** 选中节点的详情 */
    private select(node: MapNode): void {
        this.selectedName = node.name;
        for (const el of this.contentEl.querySelectorAll('.nw-world-map-node, .nw-world-map-graph-node')) {
            const row = el as HTMLElement | SVGElement;
            row.removeClass('is-selected');
            if (row.getAttribute('data-name') === node.name) row.addClass('is-selected');
        }
        if (!this.detailEl) return;
        this.detailEl.empty();
        this.detailEl.createEl('h4', { text: node.name });
        this.renderImage(node);
        const field = (label: string, value: string): void => {
            if (!value) return;
            const row = this.detailEl!.createDiv({ cls: 'nw-world-map-field' });
            row.createSpan({ cls: 'nw-world-map-field-label', text: label });
            row.createSpan({ cls: 'nw-world-map-field-value', text: value });
        };
        field(t('worldMap.fieldType'), node.type);
        field(t('worldMap.fieldRegion'), node.region);
        field(t('worldMap.fieldImportance'), node.importance);
        field(t('worldMap.fieldGeography'), node.geography);
        field(t('worldMap.fieldResidents'), node.residents);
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
        field(
            t('worldMap.fieldCharacters'),
            node.visitCharacters.length > 0 ? node.visitCharacters.join('、') : t('worldMap.none'),
        );
        this.renderRelated(node);
        const actions = this.detailEl.createDiv({ cls: 'nw-world-map-actions' });
        const open = actions.createEl('button', { cls: 'nw-btn nw-btn-secondary', text: t('worldMap.openCard') });
        open.addEventListener('click', () => {
            const file = this.app.vault.getAbstractFileByPath(node.path);
            if (file instanceof TFile) {
                void this.app.workspace.getLeaf(false).openFile(file);
                this.close();
            }
        });
        if (node.image) {
            const remove = actions.createEl('button', { cls: 'nw-btn nw-btn-secondary', text: t('worldMap.removeImage') });
            remove.addEventListener('click', () => void this.removeImage(node));
        }
        const pick = actions.createEl('button', { cls: 'nw-btn nw-btn-secondary', text: t('worldMap.setImage') });
        pick.addEventListener('click', () => this.pickImage(node));
        const ai = actions.createEl('button', { cls: 'nw-btn nw-btn-secondary', text: t('worldMap.aiImage') });
        ai.addEventListener('click', () => void this.generateMapImage(node, ai));
    }

    /** 详情里的地图图片 */
    private renderImage(node: MapNode): void {
        if (!this.detailEl) return;
        const wrap = this.detailEl.createDiv({ cls: 'nw-world-map-image' });
        if (!node.image) {
            wrap.createSpan({ cls: 'nw-world-map-image-empty', text: t('worldMap.noImage') });
            return;
        }
        const src = /^https?:\/\//i.test(node.image)
            ? node.image
            : this.app.vault.adapter.getResourcePath(node.image);
        const img = wrap.createEl('img', { attr: { src, alt: node.name } });
        img.addEventListener('error', () => {
            wrap.empty();
            wrap.createSpan({ cls: 'nw-world-map-image-empty', text: t('worldMap.imageMissing') });
        });
    }

    /** 关联要素（地点卡正文 wiki-link） */
    private renderRelated(node: MapNode): void {
        if (!this.detailEl || node.related.length === 0) return;
        const row = this.detailEl.createDiv({ cls: 'nw-world-map-field' });
        row.createSpan({ cls: 'nw-world-map-field-label', text: t('worldMap.fieldRelated') });
        const value = row.createSpan({ cls: 'nw-world-map-field-value nw-world-map-related' });
        for (const name of node.related) {
            const target = this.app.metadataCache.getFirstLinkpathDest(name, node.path);
            if (!target) {
                value.createSpan({ cls: 'nw-world-map-related-item', text: name });
                continue;
            }
            const link = value.createEl('a', { cls: 'nw-world-map-related-item', text: name });
            link.addEventListener('click', (event) => {
                event.preventDefault();
                void this.app.workspace.getLeaf(false).openFile(target);
            });
        }
    }

    /** 选择本地图片并写入地点卡 */
    private pickImage(node: MapNode): void {
        if (isReadOnlyBlocked(this.plugin.settings, 'write-setting')) {
            new Notice(t('worldMap.readOnly'));
            return;
        }
        const input = this.detailEl?.createEl('input', {
            type: 'file',
            attr: { accept: 'image/png,image/jpeg,image/webp' },
        });
        if (!input) return;
        input.addClass('nw-u-d-none');
        input.addEventListener('change', () => {
            const file = input.files?.[0];
            if (!file) {
                input.remove();
                return;
            }
            void (async () => {
                try {
                    const ext = (file.name.split('.').pop() || 'png').toLowerCase();
                    const data = await file.arrayBuffer();
                    const path = await saveLocationImage(this.app, this.project, node.path, data, ext);
                    node.image = path;
                    new Notice(t('worldMap.imageSaved'));
                    this.select(node);
                } catch (e) {
                    log.warn('[WorldMap] failed to save map image:', e instanceof Error ? e.message : String(e));
                    new Notice(t('worldMap.imageSaveFailed'));
                } finally {
                    input.remove();
                }
            })();
        });
        input.click();
    }

    /** 移除地图图片字段 */
    private async removeImage(node: MapNode): Promise<void> {
        if (isReadOnlyBlocked(this.plugin.settings, 'write-setting')) {
            new Notice(t('worldMap.readOnly'));
            return;
        }
        try {
            await clearLocationImage(this.app, node.path);
            node.image = '';
            this.select(node);
        } catch (e) {
            log.warn('[WorldMap] failed to clear map image:', e instanceof Error ? e.message : String(e));
            new Notice(t('worldMap.imageSaveFailed'));
        }
    }

    /** AI 生成地图图片（OpenAI 兼容 /images/generations） */
    private async generateMapImage(node: MapNode, button: HTMLButtonElement): Promise<void> {
        if (isReadOnlyBlocked(this.plugin.settings, 'write-setting')) {
            new Notice(t('worldMap.readOnly'));
            return;
        }
        const settings = this.plugin.settings;
        const model = String(settings.imageGenerationModel || '').trim();
        if (!model) {
            new Notice(t('worldMap.aiImageNeedConfig'));
            return;
        }
        const providerId = String(settings.imageGenerationProviderId || '').trim()
            || this.plugin.getCurrentProviderId()
            || '';
        const provider = this.plugin.getAllProviders().find((item) => item.id === providerId);
        const headerSource = settings.customProviders?.find((item) => item.id === providerId);
        const endpoint = provider?.endpoint || settings.apiEndpoint;
        const apiKey = provider
            ? String(settings.providerKeys?.[provider.id] || '')
            : String(settings.apiKey || '');
        let worldview = '';
        try {
            const worldviewPath = pjWorldview(this.project);
            if (await this.app.vault.adapter.exists(worldviewPath)) {
                worldview = (await this.app.vault.adapter.read(worldviewPath)).slice(0, 600);
            }
        } catch (e) { // silent-ok: 世界观只用于提示词增强，读不到不影响生图
            log.warn('[WorldMap] failed to read worldview:', e instanceof Error ? e.message : String(e));
        }
        const prompt = buildMapImagePrompt({
            name: node.name,
            type: node.type,
            region: node.region,
            description: node.description,
            geography: node.geography,
            residents: node.residents,
            worldview,
        });
        button.setAttribute('disabled', 'true');
        button.setText(t('worldMap.aiImageGenerating'));
        new Notice(t('worldMap.aiImageGenerating'));
        try {
            const image = await generateImage({
                endpoint,
                apiKey,
                model,
                size: settings.imageGenerationSize || '1024x1024',
                headers: headerSource?.headers,
            }, prompt);
            const ext = image.mime.includes('jpeg') ? 'jpg' : image.mime.includes('webp') ? 'webp' : 'png';
            const path = await saveLocationImage(this.app, this.project, node.path, image.data, ext);
            node.image = path;
            new Notice(t('worldMap.imageSaved'));
            this.select(node);
        } catch (e) {
            log.warn('[WorldMap] AI image generation failed:', e instanceof Error ? e.message : String(e));
            new Notice(t('worldMap.aiImageFailed', {
                error: e instanceof Error ? e.message : String(e),
            }));
            button.removeAttribute('disabled');
            button.setText(t('worldMap.aiImage'));
        }
    }

    /** 打开既有生成地点弹窗（不另造写入口） */
    private openGenerator(): void {
        if (isReadOnlyBlocked(this.plugin.settings, 'write-setting')) {
            new Notice(t('worldMap.readOnly'));
            return;
        }
        // 从项目 A 的地图进入生成：预选 A，避免默认落到列表第一个项目。
        this.plugin._pendingEntityProject = this.project;
        new GenerateLocationModal(this.app, this.plugin).open();
    }
}

/** 指针坐标 → SVG 布局坐标 */
function clientToSvg(svg: SVGSVGElement, event: PointerEvent): { x: number; y: number } {
    const matrix = svg.getScreenCTM();
    if (!matrix) return { x: 0, y: 0 };
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return { x: point.x, y: point.y };
}

/** 拖动后同步节点与连线坐标 */
function updateNetworkNodePosition(
    svg: SVGSVGElement,
    name: string,
    positions: Map<string, { x: number; y: number }>,
): void {
    const point = positions.get(name);
    if (!point) return;
    for (const el of svg.querySelectorAll('.nw-world-map-graph-node')) {
        if (el.getAttribute('data-name') !== name) continue;
        const circle = el.querySelector('circle');
        const label = el.querySelector('text');
        circle?.setAttribute('cx', String(point.x));
        circle?.setAttribute('cy', String(point.y));
        if (label) {
            const radius = Number(circle?.getAttribute('r') ?? 7);
            label.setAttribute('x', String(point.x));
            label.setAttribute('y', String(point.y + (radius >= 12 ? 26 : 18)));
        }
    }
    for (const element of svg.querySelectorAll('line')) {
        if (element.dataset.from === name) {
            element.setAttribute('x1', String(point.x));
            element.setAttribute('y1', String(point.y));
        }
        if (element.dataset.to === name) {
            element.setAttribute('x2', String(point.x));
            element.setAttribute('y2', String(point.y));
        }
    }
}

/** `[[区域]]` / `区域` → 区域名 */
function normalizeRegion(value: string): string {
    const match = value.match(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/);
    return (match ? match[1] : value).trim();
}

/** 逗号/顿号/分号分隔 → 去重列表 */
function splitList(value: string): string[] {
    return value
        .split(/[,，、;；/|]/)
        .map((item) => item.trim())
        .filter(Boolean)
        .filter((item, index, list) => list.indexOf(item) === index);
}

/** 地点卡正文里的 wiki-link → 关联要素名（过滤表头占位） */
function extractRelatedLinks(body: string, selfName: string): string[] {
    const out: string[] = [];
    for (const match of body.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]+)?\]\]/g)) {
        const name = match[1].trim();
        if (!name || name === selfName || ENTITY_LINK_PLACEHOLDERS.has(name) || out.includes(name)) continue;
        out.push(name);
    }
    return out.slice(0, 20);
}
