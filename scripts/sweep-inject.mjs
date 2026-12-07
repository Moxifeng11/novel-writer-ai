/**
 * sweep-inject.mjs — 分块注入式命令巡检
 *
 * 前两版的问题：
 *  - 每命令一个 `obsidian eval` 进程：~35s/条，112 条要 1 小时
 *  - 单次 eval 塞整个循环：超长代码被静默丢弃（进度停 0、无任何日志）
 *
 * 本版把代码拆成两个小段注入：① 设参数与状态槽 ② 启动异步循环。
 * 之后由 Node 侧轮询 window.__sweepOut 取结果。
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const args = process.argv.slice(2);
const outArg = args.find(a => a.startsWith('--out='));
const OUT = outArg ? outArg.slice(6) : 'tmp/sweep-inject.json';
const onlyArg = args.find(a => a.startsWith('--only='));
const ONLY = onlyArg ? new Set(onlyArg.slice(7).split(',').filter(Boolean)) : null;

const SKIP = new Set([
    'switch-provider', 'novel-writer-create-project', 'novel-writer-create-short',
    'novel-writer-create-script', 'novel-writer-rename-project', 'novel-writer-toggle-pet',
    'novel-writer-prune-sessions', 'novel-writer-open-settings',
]);

function evalCode(code, timeout = 90_000) {
    const out = execFileSync('obsidian', ['eval', `code=${code}`], { encoding: 'utf8', timeout });
    return out.split(/\r?\n/).filter(Boolean).pop() ?? '';
}

const commands = execFileSync('obsidian', ['commands'], { encoding: 'utf8', timeout: 60_000 })
    .split(/\r?\n/)
    .filter(line => line.startsWith('novel-writer-ai:'))
    .map(line => line.trim().slice('novel-writer-ai:'.length))
    .filter(id => !SKIP.has(id))
    .filter(id => !ONLY || ONLY.has(id));

// ── 第 1 段：塞参数（命令清单 + 状态槽） ──
const listJson = JSON.stringify(commands);
evalCode(`(() => {
  window.__sweepCmds = ${listJson};
  window.__sweepOut = [];
  window.__sweepTotal = window.__sweepCmds.length;
  window.__sweepDone = false;
  return 'seeded:' + window.__sweepTotal;
})()`);
console.log(`[inject] 已注入 ${commands.length} 个命令`);

// ── 第 2 段：启动异步循环（短代码，只引用上面的槽位） ──
evalCode(`(() => {
  const VIEWS = ['novel-writer-memory-graph','novel-writer-planning-canvas','novel-writer-home','novel-writer-full-writer',
    'novel-writer-co-writing','novel-writer-knowledge-base','novel-writer-reader-preview','novel-writer-agent-workbench',
    'novel-writer-writing-fingerprint','novel-writer-project-side-panel'];
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  void (async () => {
    const files = app.vault.getMarkdownFiles()
      .filter(f => f.path.startsWith('长篇小说/') && f.path.includes('正文') && f.path.endsWith('.md'))
      .filter(f => !f.path.includes('_versions') && !f.path.includes('.pending'))
      .sort((a, b) => a.path.localeCompare(b.path));
    const chapter = files[0]?.path || '';
    window.__sweepChapter = chapter;

    for (const cmd of window.__sweepCmds) {
      document.querySelectorAll('.modal-container').forEach(el => el.remove());
      for (const t of VIEWS) app.workspace.getLeavesOfType(t).forEach(l => l.detach());
      if (chapter) {
        const f = app.vault.getAbstractFileByPath(chapter);
        if (f) { try { await app.workspace.getLeaf(false).openFile(f); } catch {} }
      }
      const baseModals = document.querySelectorAll('.modal-container').length;
      const baseNotices = [...document.querySelectorAll('.notice')].map(n => (n.textContent || '').trim());
      const baseFile = app.workspace.getActiveFile?.()?.path || '';
      let thrown = '';
      try { app.commands.executeCommandById('novel-writer-ai:' + cmd); }
      catch (e) { thrown = String((e && e.message) || e); }
      await sleep(850);
      const activeFile = app.workspace.getActiveFile?.()?.path || '';
      window.__sweepOut.push({
        cmd,
        thrown,
        modals: document.querySelectorAll('.modal-container').length - baseModals,
        newViews: VIEWS.filter(t => app.workspace.getLeavesOfType(t).length > 0),
        openedFile: activeFile && activeFile !== baseFile ? activeFile : '',
        newNotices: [...document.querySelectorAll('.notice')].map(n => (n.textContent || '').trim())
          .filter(t => !baseNotices.includes(t)),
        modalTitles: [...document.querySelectorAll('.modal-container h1, .modal-container h2')]
          .map(h => (h.textContent || '').trim()).slice(0, 2),
      });
    }
    window.__sweepDone = true;
  })();
  return 'started';
})()`);

// ── 轮询取结果 ──
let results = null;
for (let i = 0; i < 900; i++) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
    const probe = evalCode('code=JSON.stringify({n:(window.__sweepOut||[]).length, done: !!window.__sweepDone})');
    const clean = probe.replace(/^=>\s*/, '').trim();
    let state;
    try { state = JSON.parse(clean); } catch { continue; }
    if (i % 15 === 0) console.log(`[inject] 进度 ${state.n}/${commands.length}`);
    if (state.done) {
        const raw = evalCode('code=JSON.stringify(window.__sweepOut)', 180_000);
        results = JSON.parse(raw.replace(/^=>\s*/, '').trim());
        break;
    }
}

if (!results) {
    console.error('[inject] 超时未完成');
    process.exit(1);
}

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(results, null, 2), 'utf8');

const none = results.filter(r => !r.thrown && r.modals === 0 && r.newViews.length === 0 && !r.openedFile);
const errs = results.filter(r => r.thrown);
console.log(`[inject] 写入 ${OUT}（${results.length} 条）`);
console.log(`[inject] 抛错 ${errs.length}：${errs.map(r => r.cmd).join(', ') || '-'}`);
console.log(`[inject] 无结果 ${none.length}：`);
for (const r of none) console.log(`   ${r.cmd} → ${r.newNotices.join(' / ').slice(0, 90) || '(完全静默)'}`);
