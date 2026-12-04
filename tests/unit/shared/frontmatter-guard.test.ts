/**
 * frontmatter 写入护栏回归：重复顶层键去重 + 空值行写入。
 *
 * 背景（2026-11-03 第三章实测）：旧版字符串级 `updateFrontmatterField` 对空值行
 * `entity_last_changed_at:` 匹配失败后又在顶部插入同名键，产生重复键；
 * 结算时 Obsidian 解析 YAML 抛 `Map keys must be unique`，整个结算报错。
 */
import { describe, expect, it, vi } from 'vitest';
import { TFile } from 'obsidian';
import { dedupeFrontmatterKeys, setFrontmatterArray, setFrontmatterValue } from '../../../shared/frontmatter';
import { ObsidianFrontmatter } from '../../../shared/file-system-port';

describe('dedupeFrontmatterKeys', () => {
    it('重复顶层键保留首次出现，丢弃后续', () => {
        const input = [
            '---',
            'title: 书甲',
            'entity_last_changed_at: 第3章',
            'entity_last_changed_reason: 结算',
            'entity_last_changed_at:',
            'entity_last_changed_reason:',
            'status: draft',
            '---',
            '',
            '正文',
        ].join('\n');
        const output = dedupeFrontmatterKeys(input);
        expect(output).toContain('entity_last_changed_at: 第3章');
        expect(output).toContain('entity_last_changed_reason: 结算');
        expect(output.match(/entity_last_changed_at:/g)?.length).toBe(1);
        expect(output).toContain('status: draft');
        expect(output.endsWith('正文')).toBe(true);
    });

    it('缩进列表行不被当成键，原样保留', () => {
        const input = [
            '---',
            'tags:',
            '  - 人物',
            '涉及章节:',
            '  - 第1章',
            '---',
            '',
            '正文',
        ].join('\n');
        expect(dedupeFrontmatterKeys(input)).toBe(input);
    });

    it('无 frontmatter 或无重复时原样返回', () => {
        expect(dedupeFrontmatterKeys('# 无头材料')).toBe('# 无头材料');
        const single = '---\ntitle: a\n---\nbody';
        expect(dedupeFrontmatterKeys(single)).toBe(single);
    });

    it('CRLF frontmatter 无重复时不得误判为有重复', () => {
        const input = '---\r\ntitle: a\r\nstatus: draft\r\n---\r\nbody';
        expect(dedupeFrontmatterKeys(input)).toBe(input);
    });

    it('YAML 序列项（- name: a）不是顶层键，不得被去重删除', () => {
        const input = '---\nitems:\n- name: a\n- name: b\n---\nbody';
        expect(dedupeFrontmatterKeys(input)).toBe(input);
    });
});

describe('setFrontmatterValue', () => {
    it('空值行 key: 也能命中并更新（旧实现会在此处插出重复键）', () => {
        const input = '---\nentity_last_changed_at:\nentity_status: active\n---\nbody';
        const output = setFrontmatterValue(input, 'entity_last_changed_at', '第3章');
        expect(output).toContain('entity_last_changed_at: 第3章');
        expect(output.match(/entity_last_changed_at:/g)?.length).toBe(1);
    });

    it('已有重复键时收敛为一行', () => {
        const input = '---\n当前状态: 受伤\n当前状态:\nentity_status: active\n---\nbody';
        const output = setFrontmatterValue(input, '当前状态', '清醒');
        expect(output.match(/当前状态:/g)?.length).toBe(1);
        expect(output).toContain('当前状态: 清醒');
    });

    it('键不存在时插入 frontmatter 开头', () => {
        const input = '---\ntitle: a\n---\nbody';
        const output = setFrontmatterValue(input, 'entity_status', 'active');
        expect(output).toBe('---\nentity_status: active\ntitle: a\n---\nbody');
    });

    it('值里的 $&/$`/$\' 不被 String.replace 当替换模式展开', () => {
        const input = '---\nnote: old\ntitle: a\n---\nbody';
        const output = setFrontmatterValue(input, 'note', "$& $` $'");
        expect(output).toContain('title: a');
        expect(output.endsWith('body')).toBe(true);
        expect(output.match(/^---$/gm)?.length).toBe(2);
    });

    it('含冒号/换行的值被序列化为引号标量，不破坏 frontmatter', () => {
        const input = '---\ntitle: old\nstatus: draft\n---\nbody';
        const output = setFrontmatterValue(input, 'title', 'a: b\nc');
        expect(output).toContain('title: "a: b\\nc"');
        expect(output).toContain('status: draft');
        expect(output.endsWith('body')).toBe(true);
    });

    it('闭合行带尾随空格的 frontmatter 也能写入', () => {
        const input = '---\ntitle: a\n--- \nbody';
        const output = setFrontmatterValue(input, 'title', 'b');
        expect(output).toContain('title: b');
        expect(output.endsWith('body')).toBe(true);
    });
});

describe('ObsidianFrontmatter.processFrontmatter 重复键自愈', () => {
    it('首次抛 Map keys must be unique 时去重后重试', async () => {
        const raw = [
            '---',
            '当前状态: 受伤',
            'entity_last_changed_at: 第2章',
            '当前状态:',
            '---',
            '',
            '正文',
        ].join('\n');
        let content = raw;
        const calls: Array<(fm: Record<string, unknown>) => void> = [];
        const app = {
            fileManager: {
                processFrontMatter: vi.fn(async (_file: TFile, updater: (fm: Record<string, unknown>) => void) => {
                    calls.push(updater);
                    if (calls.length === 1) {
                        const err = new Error('Map keys must be unique at line 23, column 1');
                        throw err;
                    }
                    updater({ 当前状态: '清醒' });
                }),
            },
            vault: {
                read: vi.fn(async () => content),
                modify: vi.fn(async (_file: TFile, text: string) => {
                    content = text;
                }),
            },
        };
        const fm = new ObsidianFrontmatter(app as never);
        await fm.processFrontmatter(new TFile() as never, (data) => {
            data['当前状态'] = '清醒';
            data['entity_last_changed_reason'] = '结算';
        });

        expect(app.vault.modify).toHaveBeenCalledTimes(1);
        const written = app.vault.modify.mock.calls[0][1] as string;
        expect(written.match(/当前状态:/g)?.length).toBe(1);
        expect(calls.length).toBe(2);
    });

    it('其他错误原样抛出，不做去重重试', async () => {
        const app = {
            fileManager: {
                processFrontMatter: vi.fn(async () => {
                    throw new Error('disk full');
                }),
            },
            vault: {
                read: vi.fn(),
                modify: vi.fn(),
            },
        };
        const fm = new ObsidianFrontmatter(app as never);
        await expect(fm.processFrontmatter(new TFile() as never, () => undefined)).rejects.toThrow('disk full');
        expect(app.vault.modify).not.toHaveBeenCalled();
    });
});


describe('setFrontmatterArray', () => {
    it('块状数组整体替换为内联流式数组，不留孤儿缩进行', () => {
        const input = ['---', '涉及人物:', '  - 沈砚', '  - 姜晚', 'status: written', '---', '', '正文'].join('\n');
        const output = setFrontmatterArray(input, '涉及人物', ['沈砚', '顾青']);
        expect(output).toContain('涉及人物: ["沈砚","顾青"]');
        expect(output).not.toContain('  - 沈砚');
        expect(output.match(/涉及人物:/g)?.length).toBe(1);
        expect(output).toContain('status: written');
        expect(output).toContain('正文');
    });

    it('内联数组格式能被命中并合并（旧实现只认块状，永远匹配不到）', () => {
        const input = ['---', '涉及人物: ["甲"]', '---', '', '正文'].join('\n');
        const output = setFrontmatterArray(input, '涉及人物', ['甲', '乙']);
        expect(output).toContain('涉及人物: ["甲","乙"]');
        expect(output.match(/涉及人物:/g)?.length).toBe(1);
    });

    it('历史重复键连同各自的续行收敛为一行', () => {
        const input = ['---', '涉及人物:', '  - 甲', '涉及人物: ["乙"]', '---', '', '正文'].join('\n');
        const output = setFrontmatterArray(input, '涉及人物', ['甲', '丙']);
        expect(output.match(/涉及人物:/g)?.length).toBe(1);
        expect(output).toContain('涉及人物: ["甲","丙"]');
        expect(output).not.toContain('  - 甲');
    });

    it('空值行 key: 也能替换', () => {
        const input = ['---', '涉及人物:', '---', '', '正文'].join('\n');
        const output = setFrontmatterArray(input, '涉及人物', ['甲']);
        expect(output).toContain('涉及人物: ["甲"]');
    });

    it('值里的 $& 不会被 String.replace 当替换模式展开', () => {
        const input = ['---', '涉及人物:', '---', '', '正文'].join('\n');
        const output = setFrontmatterArray(input, '涉及人物', ['A$&B']);
        expect(output).toContain('A$&B');
    });

    it('无 frontmatter 时原样返回', () => {
        const input = '正文没有 frontmatter';
        expect(setFrontmatterArray(input, '涉及人物', ['甲'])).toBe(input);
    });

    it('CRLF 文件保持 CRLF', () => {
        const input = ['---', 'status: written', '涉及人物:', '  - 甲', '---', '', '正文'].join('\r\n');
        const output = setFrontmatterArray(input, '涉及人物', ['甲', '乙']);
        expect(output).toContain('\r\n');
        expect(output.split('\r\n').some(line => line.includes('涉及人物: ["甲","乙"]'))).toBe(true);
        expect(output.replace(/\r\n/g, '')).not.toContain('\n');
    });
});
