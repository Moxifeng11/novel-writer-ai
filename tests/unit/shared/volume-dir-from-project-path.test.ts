/**
 * volume-dir-from-project-path.test.ts — 卷目录解析必须对「项目名含正则元字符」安全
 *
 * 背景：四个弹窗曾把项目名原样拼进 new RegExp(project + '/...')，
 * 项目名带 ( [ + 等字符时卷列表静默为空（重建章节 / 诊断 / 跨卷快照 / 续写章节不可用）。
 * 这里钉住 shared/paths 的安全实现：先按 project + '/' 划项目边界，再用固定正则取卷目录。
 */
import { describe, expect, it } from 'vitest';
import { collectVolumeDirs, volumeDirFromProjectPath } from '@/shared/paths';

const PROJECT = '长篇小说/书A';
const BODY = PROJECT + '/03-大纲与章节/正文';
const STEP = PROJECT + '/03-大纲与章节/步骤结果';

describe('volumeDirFromProjectPath', () => {
    it('从正文路径取出卷目录名', () => {
        expect(volumeDirFromProjectPath(BODY + '/第2卷/第3章_正文.md', PROJECT)).toBe('第2卷');
    });

    it('从步骤结果路径取出卷目录名', () => {
        expect(volumeDirFromProjectPath(STEP + '/第10卷/第1章/信息规划.md', PROJECT)).toBe('第10卷');
    });

    it('项目名含正则元字符时仍能解析（不再把项目名拼进正则）', () => {
        const project = '长篇小说/书(修订)';
        const path = project + '/03-大纲与章节/正文/第3卷/第1章_正文.md';
        expect(volumeDirFromProjectPath(path, project)).toBe('第3卷');
        const bracketProject = '短篇小说/a[1]+b';
        const bracketPath = bracketProject + '/03-大纲与章节/步骤结果/第4卷/第1章/信息规划.md';
        expect(volumeDirFromProjectPath(bracketPath, bracketProject)).toBe('第4卷');
    });

    it('前缀相同的其它项目不误匹配（书A vs 书AB）', () => {
        const other = PROJECT + 'B/03-大纲与章节/正文/第9卷/第1章_正文.md';
        expect(volumeDirFromProjectPath(other, PROJECT)).toBeNull();
    });

    it('项目外路径、正文根下直接文件、非卷子目录都返回 null', () => {
        expect(volumeDirFromProjectPath('其它项目/03-大纲与章节/正文/第1卷/第1章_正文.md', PROJECT)).toBeNull();
        expect(volumeDirFromProjectPath(BODY + '/第1章_正文.md', PROJECT)).toBeNull();
        expect(volumeDirFromProjectPath(BODY + '/草稿/第1章_正文.md', PROJECT)).toBeNull();
        expect(volumeDirFromProjectPath(STEP + '/归档/第1章/信息规划.md', PROJECT)).toBeNull();
    });

    it('空参数安全返回 null', () => {
        expect(volumeDirFromProjectPath('', PROJECT)).toBeNull();
        expect(volumeDirFromProjectPath(BODY + '/第1卷/第1章_正文.md', '')).toBeNull();
        expect(volumeDirFromProjectPath(BODY + '/第1卷/第1章_正文.md', PROJECT + '/')).toBe('第1卷');
    });

    it('反斜杠路径归一化后也能解析', () => {
        const winPath = '长篇小说\\书A\\03-大纲与章节\\正文\\第5卷\\第1章_正文.md';
        expect(volumeDirFromProjectPath(winPath, PROJECT)).toBe('第5卷');
    });
});

describe('collectVolumeDirs', () => {
    it('去重并按首次出现顺序返回', () => {
        const files = [
            BODY + '/第2卷/第1章_正文.md',
            STEP + '/第1卷/第1章/信息规划.md',
            BODY + '/第2卷/第2章_正文.md',
            '其它项目/03-大纲与章节/正文/第9卷/第1章_正文.md',
        ];
        expect(collectVolumeDirs(files, PROJECT)).toEqual(['第2卷', '第1卷']);
    });

    it('空列表返回空数组', () => {
        expect(collectVolumeDirs([], PROJECT)).toEqual([]);
    });
});
