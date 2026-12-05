/**
 * AR47 缺陷 63：实体名提取的 frontmatter 边界只认 LF。
 *
 * 复现：`StepResultSaver.extractEntityNames` 在「正文生成落盘」与「修正稿写回正文」
 * 两条活路径上，为 `涉及人物/涉及地点/涉及势力/涉及物品功法` 生成清单：
 *
 *   patch['涉及人物'] = entityNames.chars.filter(name => 正文.includes(name))
 *
 * 名称来自逐卡读取 frontmatter：`/^---\n([\s\S]*?)\n---/` + `/^(?:名称|姓名):\s*(.+)$/m`。
 * 一旦实体卡被外部编辑器存成 CRLF（Windows 默认）或带 BOM：
 *
 * 1. 该卡解析不到名字 → 从清单消失；
 * 2. `BodyWriter.mergeFrontmatterRaw` 用「patch 值整键替换」，于是正文 frontmatter 的
 *    `涉及人物` 被写成「不完整列表」，全部卡都读不到时写成 `[]`，**覆盖**上一次结算/生成
 *    写入的正确值，且正文本身会重新落盘（旧值不可恢复）；
 * 3. 下游 `compact` 上下文的角色过滤（`template-vars-builder`）按 `涉及人物` 保留出现过的
 *    角色、裁掉其余角色的完整设定 → 被漏掉的角色从后续提示词里消失；
 *    实体状态自动同步（`updateInvolvedEntities`）的在场集合也一起丢。
 *
 * 另有一个同源问题：`saveEntities` 用 `JSON.stringify(name)` 写 `姓名`（带引号），
 * 旧提取器把引号一起当名字返回，`正文.includes('"林昭"')` 恒为 false —— 新建的实体卡
 * 即使 LF 也永远匹配不上。修复后必须去掉包裹引号再比较。
 */
import { describe, expect, it } from 'vitest';
import { StepResultSaver } from '../../../engine/step-result-saver';
import { MockFileSystem } from '../../../shared/file-system-port';

const PROJECT = '长篇小说/测试书';
const CHARS_DIR = `${PROJECT}/01-世界架构/人物`;
const LOCS_DIR = `${PROJECT}/01-世界架构/地点`;

function makeSaver(fs: MockFileSystem): StepResultSaver {
    return new StepResultSaver({ fs });
}

function card(name: string, eol = '\n', bom = false): string {
    return `${bom ? '\uFEFF' : ''}---${eol}tags: [人物]${eol}姓名: ${name}${eol}当前状态: 正常${eol}---${eol}${eol}# ${name}${eol}`;
}

describe('AR47 实体名提取容忍 BOM/CRLF（缺陷 63）', () => {
    it('LF 人物卡（基准）能提取姓名', async () => {
        const fs = new MockFileSystem();
        fs.setFile(`${CHARS_DIR}/林昭.md`, card('林昭'));
        const names = await makeSaver(fs).getEntityNames(PROJECT);
        expect(names?.chars).toEqual(['林昭']);
    });

    it('CRLF 人物卡仍能提取姓名', async () => {
        const fs = new MockFileSystem();
        fs.setFile(`${CHARS_DIR}/林昭.md`, card('林昭', '\r\n'));
        const names = await makeSaver(fs).getEntityNames(PROJECT);
        expect(names?.chars).toEqual(['林昭']);
    });

    it('BOM 开头人物卡仍能提取姓名', async () => {
        const fs = new MockFileSystem();
        fs.setFile(`${CHARS_DIR}/林昭.md`, card('林昭', '\n', true));
        const names = await makeSaver(fs).getEntityNames(PROJECT);
        expect(names?.chars).toEqual(['林昭']);
    });

    it('BOM + CRLF 地点卡仍能提取名称（非人物卡用「名称」键）', async () => {
        const fs = new MockFileSystem();
        fs.setFile(
            `${LOCS_DIR}/断魂崖.md`,
            `\uFEFF---\r\ntags: [地点]\r\n名称: 断魂崖\r\n---\r\n\r\n# 断魂崖\r\n`,
        );
        const names = await makeSaver(fs).getEntityNames(PROJECT);
        expect(names?.locs).toEqual(['断魂崖']);
    });

    it('saveEntities 写出的带引号姓名不会被连引号当名字（否则正文 includes 恒 false）', async () => {
        const fs = new MockFileSystem();
        // shared/entity-persistence#normalizeEntityContent 用 JSON.stringify(name) 补姓名
        fs.setFile(`${CHARS_DIR}/林昭.md`, card('"林昭"'));
        const names = await makeSaver(fs).getEntityNames(PROJECT);
        expect(names?.chars).toEqual(['林昭']);
    });

    it('混排（LF / CRLF / BOM+CRLF）时四类实体都完整提取，不出现丢卡', async () => {
        const fs = new MockFileSystem();
        fs.setFile(`${CHARS_DIR}/林昭.md`, card('林昭'));
        fs.setFile(`${CHARS_DIR}/沈砚.md`, card('沈砚', '\r\n'));
        fs.setFile(`${CHARS_DIR}/白露.md`, card('白露', '\r\n', true));
        fs.setFile(`${LOCS_DIR}/断魂崖.md`, `---\r\n名称: 断魂崖\r\n---\r\n`);
        const names = await makeSaver(fs).getEntityNames(PROJECT);
        expect([...(names?.chars ?? [])].sort()).toEqual([...['白露', '林昭', '沈砚']].sort());
        expect(names?.locs).toEqual(['断魂崖']);
    });
});

describe('AR47 readEntityName 标量清洗边界', () => {
    it('引号内的 # 不当 YAML 注释（姓名 "林 #1" 完整返回）', async () => {
        const fs = new MockFileSystem();
        fs.setFile(`${CHARS_DIR}/林昭.md`, card('"林 #1"'));
        const names = await makeSaver(fs).getEntityNames(PROJECT);
        expect(names?.chars).toEqual(['林 #1']);
    });

    it('未加引号时行尾注释仍被剥离（姓名: 林昭   # 注释）', async () => {
        const fs = new MockFileSystem();
        fs.setFile(`${CHARS_DIR}/林昭.md`, `---\n姓名: 林昭   # 主角\n---\n`);
        const names = await makeSaver(fs).getEntityNames(PROJECT);
        expect(names?.chars).toEqual(['林昭']);
    });

    it('「」包裹的姓名按旧行为去外层括号（AI 输出常见）', async () => {
        const fs = new MockFileSystem();
        fs.setFile(`${CHARS_DIR}/林昭.md`, `---\n姓名: 「林昭」\n---\n`);
        const names = await makeSaver(fs).getEntityNames(PROJECT);
        expect(names?.chars).toEqual(['林昭']);
    });

    it("单引号 YAML 标量按两个单引号反转义", async () => {
        const fs = new MockFileSystem();
        fs.setFile(`${CHARS_DIR}/林昭.md`, `---\n姓名: '林''昭'\n---\n`);
        const names = await makeSaver(fs).getEntityNames(PROJECT);
        expect(names?.chars).toEqual(["林'昭"]);
    });
});

describe('AR47 readEntityName 键名边界', () => {
    it('姓名备注 这类前缀键不会被误当 姓名', async () => {
        const fs = new MockFileSystem();
        fs.setFile(`${CHARS_DIR}/林昭.md`, `---\n姓名备注: 主角备份\n---\n`);
        const names = await makeSaver(fs).getEntityNames(PROJECT);
        expect(names?.chars).toEqual([]);
    });

    it('键名带空格仍能识别（姓名 : 林昭）', async () => {
        const fs = new MockFileSystem();
        fs.setFile(`${CHARS_DIR}/林昭.md`, `---\n姓名 : 林昭\n---\n`);
        const names = await makeSaver(fs).getEntityNames(PROJECT);
        expect(names?.chars).toEqual(['林昭']);
    });
});
