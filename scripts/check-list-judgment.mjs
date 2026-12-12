/**
 * check-list-judgment.mjs — 「名单即判断」反模式门禁（AR77 第二十一阶段）
 *
 * ## 为什么需要这个门禁
 *
 * 用户要求「坚决杜绝使用名单类型的程序撰写，直接使用 llm 进行」。
 * 但靠人工逐个修是不够的 —— 本阶段实测的 8 个缺陷全部是同一类反模式：
 *
 * | 反模式 | 实例 | 缺陷 |
 * |---|---|---|
 * | A. 单字语义词进判断表 | `ENVIRONMENT_WORDS` 含 `风/雨/雪/雷/电/云/雾/烟` | 201 |
 * | B. `.test()` 直接产结论 | `if (positivePatterns.test(text)) valence = 'positive'` | 200 |
 * | C. `else if` 链吞信号 | 关系增量只走第一个命中分支 | 205 |
 * | D. 同维度只保留首个 | `if (!result.some(...)) result.push(...)` | 205 |
 * | E. 单字触发整类判定 | `突然` → `surprise` | 199 |
 *
 * ## 判据（只拦能可靠识别的形态）
 *
 * 宁可漏报也不要误报：误报会让开发者绕过门禁，比没有门禁更糟。
 *
 * - **A**：名单名匹配 `WORD|KEYWORD|PATTERN|MARKER|STATES|TYPES` 且
 *   **单字中文条目占比 ≥ 30%** 且条目数 ≥ 4
 * - **C**：连续 ≥ 3 个 `else if (/.../.test(...))`
 * - **D**：`if (!xxx.some(...)) xxx.push(` 形态
 *
 * B / E 需要语义理解，不做自动判定（见 docs/STANDARD.md R-T9）。
 *
 * ## 用法
 *
 *   node scripts/check-list-judgment.mjs                 # 校验（超基线即失败）
 *   node scripts/check-list-judgment.mjs --json          # 机器读
 *   node scripts/check-list-judgment.mjs --update-baseline --note "说明"
 *
 * 退出码：0 = 通过，1 = 超基线，2 = 脚本自身错误。
 */
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIRS = ['engine', 'services', 'shared', 'ui', 'domains', 'core'];
const SKIP = /node_modules|\.git|generated|\.test\.|\.d\.ts$/;
const BASELINE = join(ROOT, '.list-judgment-baseline.json');

const CJK = /[\u4e00-\u9fff]/;
const CJK_ALL = /[\u4e00-\u9fff]/gu;

function walk(dir, out = []) {
    if (!existsSync(dir)) return out;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
            if (SKIP.test(full)) continue;
            walk(full, out);
        } else if (entry.name.endsWith('.ts')) {
            if (SKIP.test(entry.name)) continue;
            out.push(full);
        }
    }
    return out;
}

/** 名单名是否像「判断表」（而不是格式常量 / i18n key） */
const JUDGMENT_NAME = /(WORDS?|KEYWORDS?|PATTERNS?|MARKERS?|STATES?|TYPES?|_RE$|_SET$)/;
/** 明确豁免：格式/协议常量、i18n、路径 */
const FORMAT_NAME = /(HEADER|COLUMN|KEYS?$|SCHEMA|FRONTMATTER|PATH|DIR|ROUTE|COMMAND|LABEL|TITLE|PLACEHOLDER|ALIAS|SECTION|STATUS_VALUES)/i;
/**
 * 明确豁免：**语言基础**（分词/形态/虚词/标点）。
 *
 * 这些单字是**正确**的，不该改成 LLM —— 换掉只会让分词变慢变差。
 * 详见 docs/audits/2026-12-11-wordlist-inventory-audit.md §0 的分类表。
 */
const LANGUAGE_FOUNDATION_NAME = /(TONE|MODAL|PARTICLE|FUNC|FUNCTION|STOP|VERB|ACTION|ADVERB|ADJECTIVE|PUNCT|SUFFIX|PREFIX|DIALOGUE|SPEECH)/i;

/**
 * 形态 A：单字语义词进判断表。
 *
 * @param name - 名单名
 * @param items - 中文条目
 * @returns 单字占比（0-1）
 */
function singleCharRatio(items) {
    if (items.length === 0) return 0;
    const single = items.filter(s => s.length === 1 && CJK.test(s)).length;
    return single / items.length;
}

const findings = [];

for (const dir of DIRS) {
    for (const file of walk(join(ROOT, dir))) {
        const src = readFileSync(file, 'utf8');
        const relPath = relative(ROOT, file).split(sep).join('/');
        const lines = src.split(/\r?\n/);

        // ---------- 形态 A：单字语义词进判断表 ----------
        for (let i = 0; i < lines.length; i += 1) {
            const m = /^(?:\s*)(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*\[/.exec(lines[i]);
            if (!m) continue;
            const name = m[1];
            if (!JUDGMENT_NAME.test(name) || FORMAT_NAME.test(name)) continue;
            if (LANGUAGE_FOUNDATION_NAME.test(name)) continue;

            let depth = 0;
            let block = '';
            for (let j = i; j < Math.min(i + 120, lines.length); j += 1) {
                block += lines[j] + '\n';
                for (const ch of lines[j]) {
                    if (ch === '[') depth += 1;
                    else if (ch === ']') depth -= 1;
                }
                if (depth <= 0 && j > i) break;
            }
            const items = (block.match(/'[^']*'|"[^"]*"/g) || [])
                .map(s => s.slice(1, -1))
                .filter(s => CJK.test(s));
            if (items.length < 4) continue;

            const ratio = singleCharRatio(items);
            if (ratio >= 0.3) {
                const singles = items.filter(s => s.length === 1).slice(0, 8).join('/');
                findings.push({
                    rule: 'A-single-char-semantic',
                    file: relPath,
                    line: i + 1,
                    name,
                    detail: `${name}: ${Math.round(ratio * 100)}% 单字（${singles}）`,
                });
            }
        }

        // ---------- 形态 C：连续 else-if 正则链 ----------
        let chain = 0;
        let chainStart = 0;
        for (let i = 0; i < lines.length; i += 1) {
            const isElseIfTest = /\}\s*else\s+if\s*\(\s*\/.*\/[gimsuy]*\.test\(/.test(lines[i]);
            if (isElseIfTest) {
                if (chain === 0) chainStart = i;
                chain += 1;
            } else if (chain > 0) {
                if (chain >= 3) {
                    findings.push({
                        rule: 'C-else-if-chain',
                        file: relPath,
                        line: chainStart + 1,
                        detail: `${chain} 个连续 else-if 正则判定（互斥，会吞后续信号）`,
                    });
                }
                chain = 0;
            }
        }

        // ---------- 形态 D：同维度只保留首个（仅限「带数值增量」的 push） ----------
        //
        // 只拦 push(标识符, 数值) 这种**累加语义**的写法。
        // push(url) / push(record) 这类**去重**是正确用法，不该误报
        //（实测 api-format 的 URL 去重、entity-index 的 id 去重都被误命中）。
        for (let i = 0; i < lines.length; i += 1) {
            if (!/if\s*\(\s*![\w.]+\.some\(/.test(lines[i])) continue;
            const window = lines.slice(i, i + 4).join('\n');
            // 必须有 push(标识符, 数值) 形态
            if (!/\.push\(\s*[\w.]+\s*,\s*-?[\d.]/.test(window)) continue;
            findings.push({
                rule: 'D-dedupe-drop',
                file: relPath,
                line: i + 1,
                detail: '「同键只保留首个」形态：后续同键增量会被丢弃',
            });
        }
    }
}

// ---------- 基线比对 ----------
const args = process.argv.slice(2);
const asJson = args.includes('--json');
// AR77 缺陷 236：基线 key 用「文件 + 名单名」而不是行号。
// 行号作 key 时，任何无关的插入/删除行都会让既有条目误报为「新增」，
// 逼人习惯性 --update-baseline，门禁失去意义。
const keyOf = f => `${f.file}::${f.name ?? f.line}::${f.rule}`;

const update = args.includes('--update-baseline');
const noteIdx = args.indexOf('--note');
const note = noteIdx >= 0 ? (args[noteIdx + 1] ?? '') : '';

const byRule = {};
for (const f of findings) byRule[f.rule] = (byRule[f.rule] || 0) + 1;
const total = findings.length;

if (asJson) {
    console.log(JSON.stringify({ total, byRule, findings }, null, 2));
    process.exit(0);
}

if (update) {
    writeFileSync(BASELINE, JSON.stringify({
        updatedAt: new Date().toISOString().slice(0, 10),
        note,
        total,
        byRule,
        findings: findings.map(keyOf).sort(),
    }, null, 2) + '\n', 'utf8');
    console.log(`[list-judgment] 基线已更新：${total} 处 / ${Object.keys(byRule).length} 类`);
    process.exit(0);
}

if (!existsSync(BASELINE)) {
    console.log(`[list-judgment] 未找到基线，请先运行 --update-baseline`);
    process.exit(2);
}

const base = JSON.parse(readFileSync(BASELINE, 'utf8'));
const baseKeys = new Set(base.findings || []);
const newOnes = findings.filter(f => !baseKeys.has(keyOf(f)));

console.log(`[list-judgment] 当前 ${total} 处（基线 ${base.total}），规则分布 ${JSON.stringify(byRule)}`);

if (newOnes.length > 0) {
    console.error(`\n❌ 新增「名单即判断」反模式 ${newOnes.length} 处（只允许减少）：`);
    for (const f of newOnes) {
        console.error(`  - [${f.rule}] ${f.file}:${f.line}  ${f.detail}`);
    }
    console.error('\n改法见 docs/STANDARD.md R-T9：判断交给 LLM，名单降级为召回；');
    console.error('或把该名单改为格式/协议常量并在此脚本 FORMAT_NAME 里登记豁免。');
    process.exit(1);
}

if (total < base.total) {
    console.log(`✅ 已下降 ${base.total - total} 处（可 --update-baseline 收紧基线）`);
} else {
    console.log('✅ 无新增反模式');
}
process.exit(0);
