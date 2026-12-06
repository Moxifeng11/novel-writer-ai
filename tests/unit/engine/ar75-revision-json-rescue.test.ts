/**
 * ar75-revision-json-rescue.test.ts — 修订 JSON 截断时抢救正文（AR75 缺陷 114）
 *
 * 真实事故：质量控制完成后自动触发「定向修订：处理 8 条质控问题（1 次调用）」，
 * 界面报「定向修订失败：结构化输出校验失败：无法解析结构化输出」，正文一字未改。
 *
 * 根因：修订契约要求模型把**完整正文**塞进 JSON 的 `body` 字段，而 `maxTokens: 8192`。
 * 第 1 章正文 5,177 字（≈8,000 token），加上 JSON 转义与 dimensions 必然超限；
 * `finish_reason=length` 时 JSON 断在中途，`parseJsonObject` 直接返回 null，
 * 于是整次修订判失败——即使模型已经把绝大部分正文写出来了。
 *
 * 契约：
 *   - JSON 完整可解析时行为不变；
 *   - JSON 被截断时从原始输出抢救 body/rewritten/polished 字段；
 *   - 抢救结果仍要走 validate* 的长度门槛（不降低校验标准）；
 *   - 无法定位字段时仍返回 null（如实失败）。
 */
import { describe, expect, it } from 'vitest';
import { rescueJsonStringField, revisionOutputBudget } from '../../../engine/harness/long-novel-tasks';

describe('截断 JSON 的正文抢救', () => {
    it('未闭合 JSON 也能取出已产出的正文', () => {
        const raw = '{"dimensions":[{"dimension":"语言质感","changed":true,"note":"收紧"}],"body":"第一段正文\\n第二段正文';
        expect(rescueJsonStringField(raw, 'body')).toBe('第一段正文\n第二段正文');
    });

    it('完整 JSON 取到完整正文（不强求以 JSON 方式解析）', () => {
        const raw = '{"body":"完整正文"}';
        expect(rescueJsonStringField(raw, 'body')).toBe('完整正文');
    });

    it('还原常见转义（引号/制表/换行/unicode）', () => {
        const raw = '{"body":"他说\\"走\\"\\t然后\\u4e00\\n结束"}';
        expect(rescueJsonStringField(raw, 'body')).toBe('他说"走"\t然后一\n结束');
    });

    it('字段不存在时返回空串', () => {
        expect(rescueJsonStringField('{"other":"x"}', 'body')).toBe('');
        expect(rescueJsonStringField('', 'body')).toBe('');
    });

    it('能用于 rewritten / polished 等其他正文字段', () => {
        expect(rescueJsonStringField('{"rewritten":"改写后', 'rewritten')).toBe('改写后');
        expect(rescueJsonStringField('{"polished":"精修后', 'polished')).toBe('精修后');
    });
});

describe('修订输出预算按正文长度放大', () => {
    it('空正文/短正文取下限 8192（不动短章行为）', () => {
        expect(revisionOutputBudget('')).toBe(8192);
        expect(revisionOutputBudget('短正文')).toBe(8192);
    });

    it('5,000 字正文拿到 >8192 的预算（覆盖 5,177 字第 1 章）', () => {
        const budget = revisionOutputBudget('五'.repeat(5000));
        expect(budget).toBeGreaterThan(8192);
        expect(budget).toBe(10048); // 5000*1.6=8000 + 2048
    });

    it('超长正文封顶 32768（不无节制放大）', () => {
        expect(revisionOutputBudget('五'.repeat(50000))).toBe(32768);
    });

    it('空白字符不计入长度', () => {
        expect(revisionOutputBudget('五'.repeat(5000) + '\n\n   \t')).toBe(10048);
    });
});

describe('契约接线', () => {
    it('三个正文类契约都接入抢救逻辑', async () => {
        const fs = await import('node:fs');
        const path = await import('node:path');
        const root = path.resolve(__dirname, '../../..');
        const src = fs.readFileSync(path.join(root, 'engine/harness/long-novel-tasks.ts'), 'utf8');
        expect(src).toMatch(/rescueJsonStringField\(raw, 'body'\)/);
        expect(src).toMatch(/rescueJsonStringField\(raw, 'rewritten'\)/);
        expect(src).toMatch(/rescueJsonStringField\(raw, 'polished'\)/);
        // 抢救后仍保留 validate 回调（不降低标准）
        expect(src).toMatch(/validate: validateRevision/);
        expect(src).toMatch(/validate: validateDeai/);
        expect(src).toMatch(/validate: validateRefine/);
    });
});
