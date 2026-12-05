/**
 * AR47 缺陷 62：写作配置的 frontmatter 边界只认 LF。
 *
 * 复现：项目根 `写作配置.md` 是用户在 Obsidian 里编辑的普通 Markdown。
 * 用记事本/其他编辑器另存后，文件变成 CRLF（Windows 默认），旧记事本还会带 BOM。
 * 旧 `parseProfile` 用 `/^---\n([\s\S]*?)\n---/`，两种情况下都匹配不到 frontmatter，
 * 于是 `load()` 静默返回 `getEmptyProfile()` 默认画像：
 *
 * - `style.primaryStyle` / `perspective` / `rhythm.pace` / `chapterTargetWords` /
 *   `techniques.*` / `customRules` 全部回到默认值；
 * - 正文生成 / 情绪规划 / 场景展开 / 协同写作四条注入链都从这个画像取文笔要求，
 *   用户配置的写作风格因此整段落空，界面无任何提示。
 *
 * 修复后必须与 LF 版本解析出一致的画像。
 *
 * 说明：真实 Obsidian 的 parseYaml/stringifyYaml 支持嵌套 YAML；测试替身是平铺实现，
 * 这里按既有 writing-profile-fingerprint-legacy.test.ts 的口径覆盖为 JSON
 * （JSON 是合法 YAML，仍是嵌套结构），避免夹具差异干扰「BOM/CRLF 边界」这一被测点。
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async (importOriginal) => {
    const actual = await importOriginal<any>();
    return {
        ...actual,
        parseYaml: (value: string) => JSON.parse(value),
        stringifyYaml: (value: unknown) => JSON.stringify(value, null, 2),
    };
});

import { WritingProfileManager } from '../../../engine/writing-profile';
import { MockFileSystem } from '../../../shared/file-system-port';

const app = {} as never;
const project = '长篇小说/测试书';
const configPath = `${project}/写作配置.md`;

/** 用户画像（非默认值）：序列化为 frontmatter 内嵌 JSON */
const PROFILE_JSON = JSON.stringify({
    projectName: '测试书',
    projectType: 'original',
    style: {
        primaryStyle: '冷峻写实',
        perspective: 'first_person',
        formalityLevel: 0.2,
    },
    rhythm: {
        pace: 'slow',
        pacingPattern: '长短句交错',
        chapterTargetWords: 3600,
        climaxFrequency: '每7章',
    },
    techniques: {
        enabled: ['留白'],
        disabled: [],
        dialogueRatio: 0.25,
        descriptionRatio: 0.45,
    },
    fingerprint: {
        templateInherited: [],
        injectionStrength: 0.8,
    },
    customRules: ['禁用感叹号'],
    consistency: {
        characterCheck: true,
        foreshadowCheck: false,
        rhythmCheck: true,
    },
    version: 3,
});

function wrapFrontmatter(inner: string, eol: string): string {
    return `---${eol}${inner}${eol}---${eol}${eol}# 写作配置${eol}${eol}`;
}

const LF_PROFILE = wrapFrontmatter(PROFILE_JSON, '\n');
const CRLF_PROFILE = wrapFrontmatter(PROFILE_JSON, '\r\n');
const BOM_LF_PROFILE = `\uFEFF${LF_PROFILE}`;
const BOM_CRLF_PROFILE = `\uFEFF${CRLF_PROFILE}`;

type Profile = Awaited<ReturnType<WritingProfileManager['load']>>;

/** 断言用户配置真正生效（而非默认画像） */
function expectUserProfile(profile: Profile): void {
    expect(profile.style.primaryStyle).toBe('冷峻写实');
    expect(profile.style.perspective).toBe('first_person');
    expect(profile.rhythm.pace).toBe('slow');
    expect(profile.rhythm.chapterTargetWords).toBe(3600);
    expect(profile.techniques.dialogueRatio).toBe(0.25);
    expect(profile.techniques.descriptionRatio).toBe(0.45);
    expect(profile.fingerprint.injectionStrength).toBe(0.8);
    expect(profile.customRules).toEqual(['禁用感叹号']);
    expect(profile.consistency.foreshadowCheck).toBe(false);
}

describe('AR47 写作配置 frontmatter 容忍 BOM/CRLF（缺陷 62）', () => {
    it('LF 配置解析出用户画像（基准）', async () => {
        const fs = new MockFileSystem();
        fs.setFile(configPath, LF_PROFILE);
        const manager = new WritingProfileManager(app, fs as never);
        expectUserProfile(await manager.load(project));
    });

    it('CRLF 配置（Windows 编辑器另存）仍解析出用户画像', async () => {
        const fs = new MockFileSystem();
        fs.setFile(configPath, CRLF_PROFILE);
        const manager = new WritingProfileManager(app, fs as never);
        expectUserProfile(await manager.load(project));
    });

    it('BOM 开头配置（记事本另存 UTF-8 带 BOM）仍解析出用户画像', async () => {
        const fs = new MockFileSystem();
        fs.setFile(configPath, BOM_LF_PROFILE);
        const manager = new WritingProfileManager(app, fs as never);
        expectUserProfile(await manager.load(project));
    });

    it('BOM + CRLF 组合仍解析出用户画像', async () => {
        const fs = new MockFileSystem();
        fs.setFile(configPath, BOM_CRLF_PROFILE);
        const manager = new WritingProfileManager(app, fs as never);
        expectUserProfile(await manager.load(project));
    });

    it('CRLF 配置解析成功后不得标记 loadFailed（否则下次保存会先写 .bak 再覆盖原配置）', async () => {
        const fs = new MockFileSystem();
        fs.setFile(configPath, CRLF_PROFILE);
        const manager = new WritingProfileManager(app, fs as never);
        const profile = await manager.load(project);
        await manager.save(project, profile);

        const listed = await fs.listFiles(project);
        expect(listed.some((f) => f.name.includes('.bak-'))).toBe(false);
        // 保存后仍是用户画像，不是默认值
        const reloaded = await new WritingProfileManager(app, fs as never).load(project);
        expect(reloaded.style.primaryStyle).toBe('冷峻写实');
    });

    it('CRLF 配置经 updateField 局部更新时，其余用户配置不丢', async () => {
        const fs = new MockFileSystem();
        fs.setFile(configPath, CRLF_PROFILE);
        const manager = new WritingProfileManager(app, fs as never);
        await manager.updateField(project, 'style.formalityLevel', 0.7);

        const reloaded = await new WritingProfileManager(app, fs as never).load(project);
        expect(reloaded.style.formalityLevel).toBe(0.7);
        expect(reloaded.style.primaryStyle).toBe('冷峻写实');
        expect(reloaded.rhythm.chapterTargetWords).toBe(3600);
    });
});
