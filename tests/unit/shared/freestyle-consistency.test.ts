/**
 * freestyle-consistency.test.ts — 自由写作模式的「全链路一致性」回归（2026-12-03 复核）
 *
 * 本轮复核发现的核心问题：自由写作开关只在**提示词**生效，判定链路有 7 处各自算字数：
 *   1. engine/body-writer.ts   freestyle 分支是死代码（没人传该 mode）
 *   2. engine/step-runner.ts   根本没接设置（脚本静默失败，改动未落地）
 *   3. engine/step-result-saver.ts  ×3  落盘判定仍按字数
 *   4. ui/services/agent-port.ts    ×2  Agent 写入仍按字数
 *   5. engine/step-definitions.ts   postCheckWordCount 后置校验仍按字数
 *   6. engine/step-definitions.ts   preCheckBodyGeneration 误报字数不足
 *   7. ui/full-writer-view.ts       ChapterStateManager 的 minBodyWords 仍按字数
 *
 * 修法：统一到 shared/thresholds.ts::bodyMinWordsForWrite（自由写作返回 undefined）。
 * 这里钉住「所有字数门禁都必须经过这个入口」，防止以后新增调用点又分裂。
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { bodyMinWordsForWrite } from '@/shared/thresholds';

const root = path.resolve(__dirname, '../../..');

/** 递归收集 ts 源文件（排除测试与 node_modules） */
function collectSources(dir: string, out: string[] = []): string[] {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name === 'node_modules' || entry.name === 'tests') continue;
            collectSources(full, out);
        } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
            out.push(full);
        }
    }
    return out;
}

describe('bodyMinWordsForWrite（唯一入口）', () => {
    it('自由写作返回 undefined（不设下限）', () => {
        expect(bodyMinWordsForWrite(3000, true)).toBeUndefined();
    });

    it('常规模式按目标字数 × 比例', () => {
        const min = bodyMinWordsForWrite(3000, false);
        expect(typeof min).toBe('number');
        expect(min).toBeGreaterThan(0);
        expect(min).toBeLessThan(3000);
    });

    it('未传 freeWrite 按常规处理（向后兼容）', () => {
        expect(typeof bodyMinWordsForWrite(3000, undefined)).toBe('number');
    });
});

describe('字数门禁不得绕过统一入口', () => {
    it('业务代码里没有直接调用 bodyMinWordsFromTarget（除 shared 自身定义）', () => {
        const offenders: string[] = [];
        for (const dir of ['engine', 'ui', 'services', 'domains', 'core']) {
            const abs = path.join(root, dir);
            if (!fs.existsSync(abs)) continue;
            for (const file of collectSources(abs)) {
                const text = fs.readFileSync(file, 'utf8');
                // 排除定义处与注释
                const code = text.split('\n')
                    .filter(line => !line.trim().startsWith('*') && !line.trim().startsWith('//'))
                    .join('\n');
                if (/\bbodyMinWordsFromTarget\s*\(/.test(code)) {
                    offenders.push(path.relative(root, file));
                }
            }
        }
        // 只允许 shared/thresholds.ts 内部实现对它调用（被 bodyMinWordsForWrite 包装）
        expect(offenders).toEqual([]);
    });

    it('step-definitions 的字数校验读取 ctx.freeWrite', () => {
        const text = fs.readFileSync(path.join(root, 'engine/step-definitions.ts'), 'utf8');
        expect(text).toContain('ctx.freeWrite');
        expect(text).toContain('bodyMinWordsForWrite');
    });

    it('step-runner / step-result-saver / agent-port 都走统一入口', () => {
        for (const rel of ['engine/step-runner.ts', 'engine/step-result-saver.ts', 'ui/services/agent-port.ts']) {
            const text = fs.readFileSync(path.join(root, rel), 'utf8');
            expect(text, rel).toContain('bodyMinWordsForWrite');
        }
    });
});

describe('内联补全的只读守卫', () => {
    it('onTrigger 在只读模式下不弹补全', () => {
        const text = fs.readFileSync(path.join(root, 'ui/inline-suggest.ts'), 'utf8');
        expect(text).toContain('isReadOnly');
        // 守卫必须在 parseTrigger 之后、返回触发信息之前
        const guardIdx = text.indexOf('isReadOnly?.()');
        const triggerReturnIdx = text.indexOf('this.kindByRange.set');
        expect(guardIdx).toBeGreaterThan(0);
        expect(guardIdx).toBeLessThan(triggerReturnIdx);
    });
});
