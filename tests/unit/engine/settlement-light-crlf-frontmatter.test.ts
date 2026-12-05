/**
 * AR22：外部编辑器保存的 CRLF / BOM 正文，轻结算必须仍能读到 frontmatter 涉及列表。
 *
 * 旧实现 engine/settlement/report-parser.ts#parseFrontmatterFromText 只认 LF 的 "---\\n"，
 * CRLF / BOM 正文被解析成空对象 → 涉及人物/地点/势力/物品功法全部为空，
 * 实体出场状态静默不更新，但正文仍被标记 settled、界面报「轻结算完成」。
 * 修复：frontmatter 边界统一走 shared/frontmatter#extractFrontmatterBlock。
 */
import { describe, expect, it } from 'vitest';
import { TFile, TFolder } from '../../__mocks__/obsidian';
import { SettlementEngine } from '../../../engine/settlement-engine';
import { pjCharFile, pjLocFile, pjBodyFile } from '../../../shared/paths';
import type { FileSystemPort, FrontmatterPort, VaultMetaPort } from '../../../shared/file-system-port';

const PROJECT = '长篇小说/测试书';
const VOL = 1;
const CHAP = 1;
const CHAP_NAME = '第1章';
const CHAP_DIR = `${PROJECT}/03-大纲与章节/步骤结果/第${VOL}卷/第${CHAP}章`;
const CHAR_A = pjCharFile(PROJECT, '甲');
const CHAR_B = pjCharFile(PROJECT, '乙');
const LOC_A = pjLocFile(PROJECT, '山门');
const BODY_PATH = pjBodyFile(PROJECT, VOL, CHAP);

function parseFm(raw: string): { fm: Record<string, unknown>; body: string } {
    const match = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
    if (!match) return { fm: {}, body: raw };
    const fm: Record<string, unknown> = {};
    for (const line of match[1].split('\n')) {
        const sep = line.indexOf(':');
        if (sep <= 0) continue;
        fm[line.slice(0, sep).trim()] = line.slice(sep + 1).trim();
    }
    return { fm, body: match[2] };
}

function serializeFm(fm: Record<string, unknown>, body: string): string {
    const lines = Object.entries(fm).map(([key, value]) => `${key}: ${value}`);
    return `---\n${lines.join('\n')}\n---\n${body}`;
}

const CHAR_SEED = (name: string) => `---
当前状态: 健康
---
# ${name}

## 变更记录
`;

const CRLF_BODY_SEED = '---\r\n涉及人物: ["甲", "乙"]\r\n涉及地点: ["山门"]\r\n---\r\n这是正文。\r\n';

function makeHarness(seed: Record<string, string>) {
    const files = new Map<string, string>(Object.entries(seed));
    const fileObjs = new Map<string, TFile>();
    const folders = new Set<string>([CHAP_DIR]);

    const ensureFileObj = (path: string): TFile => {
        let file = fileObjs.get(path);
        if (!file) {
            file = new TFile();
            file.path = path;
            file.name = path.split('/').pop() || path;
            file.basename = file.name.replace(/\.md$/, '');
            fileObjs.set(path, file);
        }
        return file;
    };
    for (const path of Object.keys(seed)) ensureFileObj(path);

    const fsPort: FileSystemPort = {
        read: async (path) => {
            const content = files.get(path);
            if (content === undefined) throw new Error(`ENOENT: ${path}`);
            return content;
        },
        write: async (path, content) => {
            files.set(path, content);
            ensureFileObj(path);
        },
        exists: async (path) => files.has(path) || folders.has(path),
        getFile: async (path) => fileObjs.get(path) || null,
        getFolder: async () => (folders.has('x') ? new TFolder() : null),
        listFiles: async () => Array.from(fileObjs.values()),
        listFolders: async () => [],
        mkdir: async (path) => { folders.add(path); },
        delete: async (path) => { files.delete(path); fileObjs.delete(path); },
        listAll: async () => [],
        rename: async () => undefined,
    };

    const frontmatter: FrontmatterPort = {
        processFrontmatter: async (file, updater) => {
            const raw = files.get(file.path) ?? '';
            const { fm, body } = parseFm(raw);
            updater(fm);
            files.set(file.path, serializeFm(fm, body));
        },
    };

    const vaultMeta: VaultMetaPort = {
        getFiles: () => Array.from(fileObjs.values()),
        getFolders: () => [],
        getAbstractFileByPath: (path) => fileObjs.get(path) || (folders.has(path) ? new TFolder() : null),
    };

    const app = {
        vault: {
            adapter: {
                read: async (path: string) => fsPort.read(path),
                write: async (path: string, content: string) => fsPort.write(path, content),
                exists: async (path: string) => fsPort.exists(path),
                mkdir: async (path: string) => fsPort.mkdir(path),
                list: async () => ({ files: [], folders: [] }),
                remove: async (path: string) => fsPort.delete(path),
            },
            getFiles: () => Array.from(fileObjs.values()),
            getAllFolders: () => [],
            getAbstractFileByPath: (path: string) => fileObjs.get(path) || (folders.has(path) ? new TFolder() : null),
        },
        metadataCache: { getFileCache: () => null },
        fileManager: {
            processFrontMatter: async (file: TFile, updater: (fm: Record<string, unknown>) => void) => {
                await frontmatter.processFrontmatter(file, updater);
            },
        },
    };

    const engine = new SettlementEngine(app as never, {
        fs: fsPort,
        frontmatter,
        vaultMeta,
        notifier: { showNotice: () => undefined } as never,
    });

    return { files, engine };
}

describe('settleLight — CRLF/BOM 正文 frontmatter（AR22）', () => {
    it('CRLF 正文仍按「涉及人物/涉及地点」更新实体出场状态并标记 settled', async () => {
        const h = makeHarness({
            [CHAR_A]: CHAR_SEED('甲'),
            [CHAR_B]: CHAR_SEED('乙'),
            [LOC_A]: '---\n当前状态: 正常\n---\n# 山门\n',
            [BODY_PATH]: CRLF_BODY_SEED,
        });

        const result = await h.engine.settleLight(PROJECT, CHAP_DIR, CHAP_NAME, CRLF_BODY_SEED);

        expect(result.mode).toBe('light');
        expect(result.updatedChars).toBe(2);
        expect(result.updatedLocations).toBe(1);
        expect(result.lightPartial).toBeUndefined();

        const { fm: fmA } = parseFm(h.files.get(CHAR_A)!);
        expect(fmA['entity_last_seen_at']).toBe(CHAP_NAME);
        const { fm: bodyFm } = parseFm(h.files.get(BODY_PATH)!);
        expect(bodyFm['status']).toBe('settled');
    });

    it('BOM + CRLF 正文仍能更新实体出场状态', async () => {
        const body = '\uFEFF---\r\n涉及人物: ["甲"]\r\n---\r\n正文。\r\n';
        const h = makeHarness({
            [CHAR_A]: CHAR_SEED('甲'),
            [BODY_PATH]: body,
        });

        const result = await h.engine.settleLight(PROJECT, CHAP_DIR, CHAP_NAME, body);

        expect(result.updatedChars).toBe(1);
        const { fm: fmA } = parseFm(h.files.get(CHAR_A)!);
        expect(fmA['entity_last_seen_at']).toBe(CHAP_NAME);
    });
});
