/**
 * ar76-character-dir-derived.test.ts — 人物目录派生产物不得当实体卡（缺陷 115）
 *
 * 真实事故：`01-世界架构/人物/出场记录.md`（结算引擎按章追加的聚合表）
 * 与人物卡同目录。人物卡扫描只排除了关键词 `人物模板`，于是：
 *   - `gatherCharacterCores` 把「角色出场记录」当成一个人物，
 *     尝试从它身上提取「欲望/恐惧/执念/创伤」灵魂层；
 *   - `gatherCharacterState` / 跨卷快照 / 蒸馏回流 / 角色名册 也都可能把它读进去。
 * 后果：上下文里出现一个名叫「出场记录」的假角色，污染人设与续写提示词。
 *
 * 契约：
 *   - `isCharacterDirNonCard` 同时排除模板与派生产物；
 *   - 正常人物卡（沈默/苏夜）不受影响；
 *   - 所有扫描人物目录的入口都走这个判定，而不是只比一个关键词。
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { isCharacterDirNonCard, CHARACTER_DIR_DERIVED_FILES } from '../../../shared/format-constants';

const root = path.resolve(__dirname, '../../..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

describe('人物目录派生产物判定', () => {
    it('出场记录.md 不是人物卡', () => {
        expect(isCharacterDirNonCard('出场记录.md')).toBe(true);
    });

    it('人物模板.md 不是人物卡（旧口径保持）', () => {
        expect(isCharacterDirNonCard('人物模板.md')).toBe(true);
    });

    it('带变体的派生产物也排除（出场记录-备份.md）', () => {
        expect(isCharacterDirNonCard('出场记录-备份.md')).toBe(true);
    });

    it('正常人物卡不受影响', () => {
        expect(isCharacterDirNonCard('沈默.md')).toBe(false);
        expect(isCharacterDirNonCard('苏夜.md')).toBe(false);
        expect(isCharacterDirNonCard('裴无咎.md')).toBe(false);
    });

    it('不含扩展名的名字也能判定', () => {
        expect(isCharacterDirNonCard('出场记录')).toBe(true);
        expect(isCharacterDirNonCard('沈默')).toBe(false);
    });

    it('派生产物清单可被外部引用（单一真源）', () => {
        expect(CHARACTER_DIR_DERIVED_FILES).toContain('出场记录.md');
    });
});

describe('扫描入口统一走判定', () => {
    const entryPoints = [
        'engine/context-manager.ts',
        'engine/chapter-state-snapshot-service.ts',
        'engine/entity-state-manager.ts',
        'engine/distill-backflow-service.ts',
        'engine/cross-volume-snapshot-service.ts',
        'engine/distill-run-service.ts',
    ];

    for (const rel of entryPoints) {
        it(`${rel} 使用 isCharacterDirNonCard`, () => {
            expect(read(rel)).toContain('isCharacterDirNonCard');
        });
    }

    it('context-manager 不再只靠单一关键词过滤', () => {
        const src = read('engine/context-manager.ts');
        // 三处人物卡读取都应改为统一判定
        expect(src).not.toMatch(/\.filter\(f => !f\.name\.includes\(CHARACTER_FILE_EXCLUDE\)\)/);
        expect(src).not.toMatch(/\.filter\(c => !c\.id\.includes\(CHARACTER_FILE_EXCLUDE\)\)/);
    });
});
