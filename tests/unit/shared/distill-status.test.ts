/**
 * distill-state / distill-status — 状态机与扫描
 *
 * 验收：哈希口径、done/stale/failed/missing 判定、processing 超时。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { MockFileSystem } from '../../../shared/file-system-port';
import { distillRecordPathForBody, distillStatePathForBody } from '../../../shared/paths';
import {
    distillBodyHash,
    isDistillFresh,
    isDistillProcessingExpired,
    parseDistillState,
    serializeDistillState,
} from '../../../shared/distill-state';
import { scanDistillCandidates, summarizeDistillCandidates } from '../../../shared/distill-status';

const PROJECT = '长篇小说/书A';
const BODY_DIR = `${PROJECT}/03-大纲与章节/正文/第1卷`;

function bodyPath(n: number): string {
    return `${BODY_DIR}/第${n}章_正文.md`;
}

function state(n: number, hash: string, status: 'done' | 'failed' | 'processing', startedAt?: string) {
    return {
        version: 1,
        chapterName: `第${n}章`,
        chapterNum: n,
        bodyHash: hash,
        status,
        protocolVersion: 2,
        ...(startedAt ? { startedAt } : {}),
    };
}

describe('distill-state', () => {
    it('parse/serialize 往返 + 坏 JSON 返回 null', () => {
        const parsed = parseDistillState(serializeDistillState(state(1, 'abc', 'done')));
        expect(parsed).toMatchObject({ chapterNum: 1, bodyHash: 'abc', status: 'done' });
        expect(parseDistillState('not-json')).toBeNull();
        expect(parseDistillState('{"status":"weird"}')).toBeNull();
    });

    it('正文哈希剥离 frontmatter，fress 判定看哈希', () => {
        const a = distillBodyHash('---\n章: 第1章\n---\n正文');
        const b = distillBodyHash('---\n章: 第2章\n---\n正文');
        expect(a).toBe(b);
        expect(isDistillFresh(state(1, a, 'done') as never, a)).toBe(true);
        expect(isDistillFresh(state(1, a, 'done') as never, 'other')).toBe(false);
    });

    it('processing 超时可重新领取', () => {
        const old = state(1, 'abc', 'processing', '2000-01-01T00:00:00.000Z') as never;
        expect(isDistillProcessingExpired(old)).toBe(true);
        const fresh = state(1, 'abc', 'processing', new Date().toISOString()) as never;
        expect(isDistillProcessingExpired(fresh)).toBe(false);
    });
});

describe('scanDistillCandidates', () => {
    let fs: MockFileSystem;

    beforeEach(async () => {
        fs = new MockFileSystem();
        await fs.mkdir(BODY_DIR);
    });

    it('区分 missing/stale/failed/done', async () => {
        await fs.write(bodyPath(1), '---\n章: 第1章\n---\n正文一');
        await fs.write(bodyPath(2), '---\n章: 第2章\n---\n正文二');
        await fs.write(bodyPath(3), '---\n章: 第3章\n---\n正文三');
        await fs.write(bodyPath(4), '---\n章: 第4章\n---\n正文四');

        const hash1 = distillBodyHash(await fs.read(bodyPath(1)));
        const hash2 = distillBodyHash(await fs.read(bodyPath(2)));
        const hash3 = distillBodyHash(await fs.read(bodyPath(3)));
        // 1 done
        await fs.write(distillStatePathForBody(bodyPath(1)), serializeDistillState(state(1, hash1, 'done')));
        await fs.write(distillRecordPathForBody(bodyPath(1)), '{"version":2,"rawProtocol":"SC|1|x|1|y|z"}');
        // 2 stale（哈希不一致）
        await fs.write(distillStatePathForBody(bodyPath(2)), serializeDistillState(state(2, 'old', 'done')));
        await fs.write(distillRecordPathForBody(bodyPath(2)), '{"version":2,"rawProtocol":"SC|1|x|1|y|z"}');
        // 3 failed
        await fs.write(distillStatePathForBody(bodyPath(3)), serializeDistillState(state(3, hash3, 'failed')));
        // 4 missing

        const list = await scanDistillCandidates(fs, PROJECT);
        expect(list.map((item) => item.status)).toEqual(['done', 'stale', 'failed', 'missing']);
        expect(summarizeDistillCandidates(list)).toEqual({ done: 1, stale: 1, failed: 1, missing: 1, processing: 0 });
    });
});
