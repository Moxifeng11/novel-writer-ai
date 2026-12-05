/**
 * AR56 缺陷 74：同人设定文件名消毒不完整——控制字符/Windows 保留名/超长名仍会写盘失败。
 *
 * `ui/full-writer/fanfic-settings-utils.ts#sanitizeFilePart` 是私有的最小实现：
 *
 *   value.replace(/[\\/:*?"<>|]/g, '').trim() || '同人设定'
 *
 * 只做了「去掉 Windows 非法字符」。相比 `shared/paths#sanitizeName` 少三件事：
 *  1. 不处理控制字符（`\u0000-\u001f` / `\u007f`）——从网页/文件粘贴的作品名可能带；
 *  2. 不处理 Windows 保留设备名（`CON` / `NUL` / `AUX` / `COM1` / `LPT1`，带扩展名同样失败）；
 *  3. 不截断超长名——macOS/Linux 单段 255 字节上限，长中文书名（如 90 个汉字 = 270 字节）
 *     直接落盘失败，而界面只会报「保存失败」。
 *
 * 复现（真实路径）：同人设定弹窗 → 填作品名（可粘贴）→ 「知识库拆解素材 → 生成草稿」或
 * 「从原著资料生成」→ `fanficSettingsFileName(workName)` → `${targetDir}/${name}设定.md`
 * → `saveFanficSettingFile` 写盘。
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/main', () => ({ default: class NovelWriterPlugin {} }));

import { fanficSettingsFileName } from '@/ui/full-writer/fanfic-settings-utils';

/** 文件名里不得出现的 Windows 非法字符 + 控制字符 */
const ILLEGAL = /[\\/:*?"<>|\u0000-\u001f\u007f]/;
const WIN_RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

describe('AR56 同人设定文件名消毒完整性（缺陷 74）', () => {
    it('普通作品名正常（基准）', () => {
        expect(fanficSettingsFileName('诡秘之主')).toBe('诡秘之主设定.md');
    });

    it('Windows 非法字符被移除（既有行为回归）', () => {
        const name = fanficSettingsFileName('a/b:c*d?e"f<g>h|i');
        expect(ILLEGAL.test(name)).toBe(false);
        expect(name.endsWith('设定.md')).toBe(true);
    });

    it('控制字符被移除（旧实现保留 \\u0001）', () => {
        const name = fanficSettingsFileName('作品\u0001名\u001f称\u007f');
        expect(ILLEGAL.test(name)).toBe(false);
        expect(name).toBe('作品名称设定.md');
    });

    it('Windows 保留设备名被规避（旧实现直接落 CON 导致写盘失败）', () => {
        for (const reserved of ['CON', 'NUL', 'AUX', 'COM1', 'LPT1', 'con']) {
            const name = fanficSettingsFileName(reserved);
            const stem = name.replace(/设定\.md$/, '');
            // 去掉尾部的「设定」后，主名不能仍是保留设备名
            expect(WIN_RESERVED.test(stem)).toBe(false);
        }
    });

    it('超长作品名被截断到 255 字节以内（旧实现 540+ 字节直接写盘失败）', () => {
        const long = '长'.repeat(200); // 600 字节
        const name = fanficSettingsFileName(long);
        expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(255);
        expect(name.endsWith('设定.md')).toBe(true);
    });

    it('超长名截断后仍稳定（同一输入两次得到同一文件名）', () => {
        const long = '剧'.repeat(150);
        expect(fanficSettingsFileName(long)).toBe(fanficSettingsFileName(long));
    });

    it('空名/纯非法字符名回退到默认（既有行为回归）', () => {
        expect(fanficSettingsFileName('   ')).toBe('同人设定设定.md');
        expect(fanficSettingsFileName('???')).toBe('同人设定设定.md');
    });
});
