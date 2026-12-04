/**
 * scan-bad-regex.mjs — 排查「反斜杠被吃」导致的正则损坏
 *
 * 背景：Git Bash heredoc / -e 传参会把 `\d`、`\w` 当成转义序列吃掉，
 * 造成 `/第(\d+)章/` 被写成 `/第(d+)章/`（匹配任意 d 字符），
 * 静默产生错误结果。本脚本扫描源码里这类损坏的正则。
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const root = path.resolve(import.meta.dirname, '..');
const dirs = ['engine', 'services', 'shared', 'ui', 'core', 'domains', 'utils'];

/**
 * 可疑模式：中文字符后紧跟 `(d+)` / `(w+)` / `(s+)` 这类**缺反斜杠**的字符类。
 *
 * 真实损坏长这样：`/第(d+)章/`（应为 `/第(\d+)章/`）。
 * 只匹配「括号内单个字母 + 量词」且紧邻中文字符的形式，避免把注释里的
 * `http(s)` 之类误判。
 */
const SUSPICIOUS = /[\u4e00-\u9fff]\([dws][+*]?\)[\u4e00-\u9fff]?/g;

let found = 0;
for (const dir of dirs) {
    const abs = path.join(root, dir);
    if (!fs.existsSync(abs)) continue;
    for (const file of walk(abs)) {
        if (!file.endsWith('.ts')) continue;
        const src = fs.readFileSync(file, 'utf8');
        const hits = [...src.matchAll(SUSPICIOUS)];
        for (const hit of hits) {
            const line = src.slice(0, hit.index ?? 0).split('\n').length;
            console.error(`${path.relative(root, file)}:${line}  ${hit[0]}`);
            found++;
        }
    }
}

function* walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) yield* walk(full);
        else yield full;
    }
}

if (found > 0) {
    console.error(`\n❌ 发现 ${found} 处可疑正则（反斜杠可能被 shell 吃掉）`);
    process.exit(1);
}
console.log('✅ 未发现损坏的正则（\\d 未被吃成 d）');
