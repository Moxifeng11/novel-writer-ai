/**
 * session-path-rewrite.ts — Agent 会话存档里的项目路径重写（纯函数）
 *
 * 放在 shared：`services/project-scoped-state-service` 需要它做改名迁移，
 * 但分层门禁不允许 services 运行时依赖 engine；engine 侧的快照模块复用同一实现。
 *
 * 为什么需要：
 * 会话按行追加 JSONL，改名只搬文件不重写内容时，`context.projects` /
 * `context.activeProject` 仍是旧路径 → 恢复校验直接拒绝（用户看起来像会话丢失），
 * 事件文本里的附件/spill 定位符也指向已迁走的旧目录。
 */

/** 额外的字面量替换：[旧前缀, 新前缀] */
export type SessionPathReplacement = readonly [string, string];

/** 把字符串转义成正则字面量（`$&` 写安全：不参与替换串展开） */
function escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 替换文本中的项目路径。
 *
 * 只替换完整路径段：`书A` 不能命中 `书A续集`。
 *
 * @param text - 原文
 * @param oldProject - 旧项目 ID
 * @param newProject - 新项目 ID
 * @param literalReplacements - 先执行的目录类字面量替换（附件/spill）
 * @returns 替换后的文本
 */
export function swapSessionProjectPaths(
    text: string,
    oldProject: string,
    newProject: string,
    literalReplacements: ReadonlyArray<SessionPathReplacement> = [],
): string {
    let next = String(text ?? '');
    // 目录类替换必须先做：它们的名字是 slug+hash，不等于项目路径，项目路径替换命中不了。
    // 必须单遍替换：逐条 split/join 时，若「旧目录」是另一条规则「新目录」的前缀
    // （项目 书A 改名 书A2 时，legacy 规则 attachments/书A 会命中已经替换出来的
    // attachments/书A2-<hash>），会把路径二次改成 书A22-<hash> 这种不存在的目录。
    // 单遍替换按最长优先匹配，每条命中只替换一次，不会级联。
    const literalMap = new Map<string, string>();
    for (const [from, to] of literalReplacements) {
        if (!from || !to || from === to) continue;
        literalMap.set(from, to);
    }
    if (literalMap.size > 0) {
        const literalPattern = [...literalMap.keys()]
            .sort((a, b) => b.length - a.length)
            .map(escapeRegExp)
            .join('|');
        next = next.replace(new RegExp(literalPattern, 'g'), matched => literalMap.get(matched) ?? matched);
    }
    if (!oldProject || !newProject || oldProject === newProject) return next;
    const escaped = escapeRegExp(oldProject);
    // 替换用函数返回值：新名称可能含 `$1`/`$&` 等字符，字符串替换串会被 JS 当成
    // 替换模式展开，把项目路径重写成 `书 /` 或重复匹配片段。
    return next.replace(
        new RegExp(`(^|[^\\w\\u4e00-\\u9fff-])${escaped}(?=$|[/\\s"'）)，。；：])`, 'g'),
        (_match, boundary: string) => `${boundary}${newProject}`,
    );
}

/** 快照里需要重写的最小结构 */
interface SnapshotLike {
    context?: {
        projects?: readonly string[];
        activeProject?: string | null;
    };
    events?: readonly unknown[];
}

/**
 * 重写快照对象里的项目路径（不改入参）。
 *
 * @param snapshot - 快照结构（多余字段原样保留）
 * @param oldProject - 旧项目 ID
 * @param newProject - 新项目 ID
 * @param literalReplacements - 目录类字面量替换
 * @returns 新快照
 */
export function rewriteSessionProjectPathsInSnapshot<T extends SnapshotLike>(
    snapshot: T,
    oldProject: string,
    newProject: string,
    literalReplacements: ReadonlyArray<SessionPathReplacement> = [],
): T {
    const context = snapshot.context
        ? {
            ...snapshot.context,
            projects: Array.isArray(snapshot.context.projects)
                ? snapshot.context.projects.map(p => (p === oldProject ? newProject : p))
                : snapshot.context.projects,
            activeProject: snapshot.context.activeProject === oldProject
                ? newProject
                : snapshot.context.activeProject,
        }
        : undefined;
    const events = Array.isArray(snapshot.events)
        ? snapshot.events.map((event) => {
            if (!event || typeof event !== 'object') return event;
            const record = event as Record<string, unknown>;
            if (typeof record.text !== 'string') return event;
            const nextText = swapSessionProjectPaths(record.text, oldProject, newProject, literalReplacements);
            return nextText === record.text ? event : { ...record, text: nextText };
        })
        : snapshot.events;
    return {
        ...snapshot,
        ...(context ? { context } : {}),
        ...(events ? { events } : {}),
    };
}

/**
 * 重写单行会话 JSONL 里的项目路径。
 *
 * 坏行（非法 JSON / 非对象）原样返回：宁可少迁移字段，也不能因为一行损坏
 * 丢掉整份会话，更不能把坏行写成 `null`。
 *
 * @param line - 原始 JSONL 行
 * @param oldProject - 旧项目 ID
 * @param newProject - 新项目 ID
 * @param literalReplacements - 目录类字面量替换
 * @returns 重写后的行
 */
export function rewriteSessionLineProjectPaths(
    line: string,
    oldProject: string,
    newProject: string,
    literalReplacements: ReadonlyArray<SessionPathReplacement> = [],
): string {
    if (!line.trim()) return line;
    try {
        const parsed = JSON.parse(line) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return line;
        return JSON.stringify(rewriteSessionProjectPathsInSnapshot(
            parsed as SnapshotLike,
            oldProject,
            newProject,
            literalReplacements,
        ));
    } catch {
        return line;
    }
}
