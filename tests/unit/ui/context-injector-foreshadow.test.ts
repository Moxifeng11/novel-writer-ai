/**
 * AR32：上下文注入器读取「待揭示伏笔」与人物卡必须走当前真源。
 *
 * 旧实现按 02-时间线与伏笔/ 目录逐文件读 frontmatter（状态:未揭示 / 内容:），
 * 而当前模板的伏笔数据是单文件 伏笔库.md 的 Markdown 表格，且该文件被旧实现
 * 显式跳过 —— 「### 待揭示伏笔」段与成功提示里的伏笔数因此恒为 0。
 * 人物卡 frontmatter 也用的 LF-only 正则，CRLF/BOM 卡整行被跳过。
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from 'obsidian';
import { ContextInjectorModal } from '@/ui/context-injector-modal';
import { stubDocument } from './support/fake-dom';

const PROJECT = '长篇小说/测试书';
const BODY_PATH = `${PROJECT}/03-大纲与章节/正文/第1卷/第01章_正文.md`;
const FORESHADOW_DB = `${PROJECT}/02-时间线与伏笔/伏笔库.md`;
const CHAR_PATH = `${PROJECT}/01-世界架构/人物/林渊.md`;

const BODY = `---
涉及人物:
  - 林渊
---

# 第一章 初入山门

<!-- 正文从这里开始 -->

山门前风雪未停。
`;

const FORESHADOW_TABLE = `---
tags:
  - 伏笔库
---

# 伏笔库

## 未回收伏笔

| # | 伏笔名称 | 重要程度 | 埋设章节 | 计划回收 | 相关人物 | 关联主线 | 当前状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 玉佩裂纹 | 高 | 第1章 | 第8章 | 林渊 | 身世主线 | 未揭示 |

## 已回收伏笔

| # | 伏笔名称 | 重要程度 | 埋设章节 | 相关人物 | 关联主线 | 回收章节 | 回收方式 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 旧日血债 | 中 | 第1章 | 林渊 | 复仇线 | 第2章 | 当面揭开 |
`;

/** 构造只带必要 metadataCache 覆盖的测试 App */
function makeApp(): App {
    const app = new App();
    const fm = { 涉及人物: ['林渊'], 涉及地点: [], 涉及势力: [], 涉及物品功法: [] };
    app.metadataCache.getFileCache = ((file: { path?: string } | null) =>
        file?.path === BODY_PATH ? { frontmatter: fm } : null) as never;
    return app;
}

/** mock Vault 的测试辅助方法（mock 专有，类型上不存在） */
type MockVault = App['vault'] & {
    _seedFile(path: string, content: string): unknown;
    readByPath(path: string): Promise<string>;
};

function mockVault(app: App): MockVault {
    return app.vault as unknown as MockVault;
}

/** 构造弹窗：obsidian mock 的 Modal 构造器不带 app 参数，需手动接入 */
function createModal(app: App): ContextInjectorModal {
    const modal = new ContextInjectorModal(app as never, {} as never);
    (modal as unknown as { app: App }).app = app;
    return modal;
}

async function inject(modal: ContextInjectorModal): Promise<string> {
    await (modal as unknown as { injectContext(path: string): Promise<void> }).injectContext(BODY_PATH);
    return mockVault(modal.app).readByPath(BODY_PATH);
}

describe('ContextInjectorModal 上下文注入（AR32）', () => {
    beforeEach(() => {
        // obsidian mock 的 Modal 构造器会创建 modalEl/contentEl，node 环境需要假 document
        stubDocument();
    });

    it('从伏笔库表格注入未揭示伏笔，已回收伏笔不注入', async () => {
        const app = makeApp();
        mockVault(app)._seedFile(BODY_PATH, BODY);
        mockVault(app)._seedFile(FORESHADOW_DB, FORESHADOW_TABLE);

        const text = await inject(createModal(app));

        expect(text).toContain('### 待揭示伏笔');
        expect(text).toContain('玉佩裂纹');
        expect(text).not.toContain('旧日血债');
    });

    it('CRLF 人物卡也能取到状态/动机/能力（不再整行跳过）', async () => {
        const app = makeApp();
        mockVault(app)._seedFile(BODY_PATH, BODY);
        mockVault(app)._seedFile(CHAR_PATH, [
            '---',
            '姓名: 林渊',
            '当前状态: 正常',
            '核心动机: 查明断剑的来历',
            '金手指/特殊能力: 听见断剑的鸣声',
            '---',
            '',
            '# 林渊',
            '',
            '青云宗外门弟子。',
        ].join('\r\n'));

        const text = await inject(createModal(app));

        expect(text).toContain('| [[林渊]] | 正常 | 查明断剑的来历 | 听见断剑的鸣声 |');
    });

    it('LF 人物卡保持原有取值格式（回归）', async () => {
        const app = makeApp();
        mockVault(app)._seedFile(BODY_PATH, BODY);
        mockVault(app)._seedFile(CHAR_PATH, [
            '---',
            '姓名: 林渊',
            '当前状态: "重伤"',
            '核心动机: 护住山门',
            '金手指/特殊能力: 剑心通明',
            '---',
            '',
            '# 林渊',
        ].join('\n'));

        const text = await inject(createModal(app));

        expect(text).toContain('| [[林渊]] | 重伤 | 护住山门 | 剑心通明 |');
    });

    it('BOM + CRLF 伏笔库同样能解析', async () => {
        const app = makeApp();
        mockVault(app)._seedFile(BODY_PATH, BODY);
        mockVault(app)._seedFile(FORESHADOW_DB, '\uFEFF' + FORESHADOW_TABLE.replace(/\n/g, '\r\n'));

        const text = await inject(createModal(app));

        expect(text).toContain('玉佩裂纹');
        expect(text).not.toContain('旧日血债');
    });
});
