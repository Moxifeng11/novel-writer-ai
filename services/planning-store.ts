/**
 * planning-store.ts — 规划画布持久化（原子写入 + 损坏兜底）
 *
 * 存储位置：`<项目>/04-项目总控/规划/画布.json`。
 * 写入走 FileTxService（暂存→提交→清理），避免写一半损坏画布。
 */

import { App, TFile } from 'obsidian';
import { createLogger } from '@/shared/logger';
import { pjPlanningCanvasFile } from '@/shared/paths';
import {
    emptyCanvas,
    PLANNING_CANVAS_VERSION,
    type PlanningCanvas,
} from '@/domains/planning/model';
import type { FileTxService } from './file-tx';

const log = createLogger('PlanningStore');

/** Canvas read result: missing / read-failed / invalid / ok */
type CanvasReadResult =
    | { kind: 'missing' }
    | { kind: 'read-failed'; reason: string }
    | { kind: 'invalid'; raw: string; reason: string }
    | { kind: 'ok'; canvas: PlanningCanvas };

/**
 * 规划画布存储。
 *
 * Read/write semantics (AR48):
 * - `load()` is the read-only display path (canvas view, planning tools): on corruption it
 *   degrades to an empty canvas and logs a warning so the view still opens.
 * - `save()` is the write path and never accepts the degraded empty canvas as a real
 *   snapshot: it first classifies the file as missing / read-failed / invalid / ok, archives
 *   the raw text as `画布.json.corrupt-<ts>.json` before rebuilding, and aborts (throwing)
 *   when the file exists but cannot be read or the archive write fails.
 *
 * Defect 64 lesson: "register chapter as event" and canvas-view persist are both
 * load → mutate → overwrite. The old `load()` degraded corruption to an empty canvas, so a
 * single drag or a single event registration silently wiped every node, edge and note.
 */
export class PlanningStore {
    private readonly app: App;
    private readonly fileTx: FileTxService;

    constructor(app: App, fileTx: FileTxService) {
        this.app = app;
        this.fileTx = fileTx;
    }

    /**
     * Read the canvas (display path); missing or corrupt yields an empty canvas.
     *
     * @param project - 项目路径
     * @returns 画布
     */
    async load(project: string): Promise<PlanningCanvas> {
        const result = await this.readCanvas(project);
        if (result.kind === 'ok') return result.canvas;
        if (result.kind === 'read-failed' || result.kind === 'invalid') {
            // Display path keeps degrading so the view can open; the write path blocks overwrite.
            log.warn('Planning canvas unreadable/corrupt; treating as empty for display:', result.reason);
        }
        return emptyCanvas();
    }

    /**
     * 保存画布（原子写入）。
     *
     * @param project - 项目路径
     * @param canvas - 画布
     * @returns 保存后的画布
     */
    async save(project: string, canvas: PlanningCanvas): Promise<PlanningCanvas> {
        // Write path validates strictly first: never write the degraded empty canvas back.
        await this.ensureWritable(project);
        const next: PlanningCanvas = { ...canvas, version: PLANNING_CANVAS_VERSION, updatedAt: Date.now() };
        await this.fileTx.run(project, [{
            path: pjPlanningCanvasFile(project),
            content: JSON.stringify(next, null, 2) + '\n',
        }]);
        return next;
    }

    /**
     * Pre-write guard: archive the raw text before rebuilding; abort when unreadable.
     *
     * @param project - project path
     * @returns nothing; throws when the file must not be overwritten
     */
    private async ensureWritable(project: string): Promise<void> {
        const result = await this.readCanvas(project);
        if (result.kind === 'missing' || result.kind === 'ok') return;
        if (result.kind === 'read-failed') {
            throw new Error(`[PlanningStore] Planning canvas read failed; write aborted to protect the original file: ${result.reason}`);
        }
        const archived = await this.archiveCorruptCanvas(project, result.raw);
        if (!archived) {
            throw new Error('[PlanningStore] Planning canvas is corrupt and archiving failed; write aborted to protect the original file');
        }
        log.warn('Planning canvas corrupt (raw text archived); rebuilding as empty:', result.reason);
    }

    /**
     * Read and validate the canvas file (missing / read-failed / invalid / ok).
     *
     * @param project - project path
     * @returns read result; corrupt results carry the raw text for archiving
     */
    private async readCanvas(project: string): Promise<CanvasReadResult> {
        const path = pjPlanningCanvasFile(project);
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) return { kind: 'missing' };
        let rawText: string;
        try {
            rawText = await this.app.vault.read(file);
        } catch (error) {
            return { kind: 'read-failed', reason: error instanceof Error ? error.message : String(error) };
        }
        let parsed: unknown;
        try {
            parsed = JSON.parse(rawText);
        } catch (error) {
            return {
                kind: 'invalid',
                raw: rawText,
                reason: `JSON parse failed: ${error instanceof Error ? error.message : String(error)}`,
            };
        }
        const canvas = parsed as Partial<PlanningCanvas> | null;
        if (!canvas || typeof canvas !== 'object' || canvas.version !== PLANNING_CANVAS_VERSION || !Array.isArray(canvas.nodes)) {
            return { kind: 'invalid', raw: rawText, reason: 'invalid structure: version mismatch or nodes is not an array' };
        }
        return {
            kind: 'ok',
            canvas: {
                version: PLANNING_CANVAS_VERSION,
                updatedAt: typeof canvas.updatedAt === 'number' ? canvas.updatedAt : Date.now(),
                nodes: canvas.nodes,
                edges: Array.isArray(canvas.edges) ? canvas.edges : [],
                notes: Array.isArray(canvas.notes) ? canvas.notes : [],
            },
        };
    }

    /**
     * Archive the corrupt canvas raw text as a sibling `.corrupt-<ts>.json`.
     *
     * @param project - project path
     * @param raw - corrupt raw text
     * @returns whether archiving succeeded; false means the caller must not overwrite
     */
    private async archiveCorruptCanvas(project: string, raw: string): Promise<boolean> {
        const path = pjPlanningCanvasFile(project);
        const backup = `${path}.corrupt-${Date.now()}.json`;
        try {
            // write-entry-allow: corrupt-canvas archive; JSON under project control dir, not Markdown
            await this.app.vault.adapter.write(backup, raw);
            return true;
        } catch (error) {
            log.error('Planning canvas archive failed; rebuild aborted to protect the original file:', error);
            return false;
        }
    }
}
