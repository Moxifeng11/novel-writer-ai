import { describe, expect, it } from 'vitest';
import { ProjectScopedStateService } from '../../../services/project-scoped-state-service';
import { pjRollbackHistoryFile, pjVersionsDir, pluginPreferenceFile, pluginStylePatternsFile } from '../../../shared/paths';
import {
    agentAttachmentFolderFor,
    agentSessionPathFor,
    agentSpillFolderFor,
    legacyAgentAttachmentFolderFor,
} from '../../../shared/project-scoped-paths';

function makeApp(seed: Record<string, string> = {}) {
    const files = new Map<string, string>(Object.entries(seed));
    const dirs = new Set<string>();
    for (const path of files.keys()) {
        const parts = path.split('/');
        for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
    }
    const adapter = {
        exists: async (p: string) => files.has(p) || dirs.has(p),
        read: async (p: string) => {
            const v = files.get(p);
            if (v === undefined) throw new Error(`ENOENT: ${p}`);
            return v;
        },
        write: async (p: string, c: string) => { files.set(p, c); },
        remove: async (p: string) => { files.delete(p); },
        rmdir: async (p: string) => { dirs.delete(p); },
        rename: async (from: string, to: string) => {
            const v = files.get(from);
            if (v === undefined) throw new Error(`ENOENT: ${from}`);
            files.delete(from);
            files.set(to, v);
        },
        mkdir: async (p: string) => { dirs.add(p); },
        list: async (p: string) => {
            const prefix = p.endsWith('/') ? p : `${p}/`;
            return {
                files: [...files.keys()].filter(x => x.startsWith(prefix) && !x.slice(prefix.length).includes('/')),
                folders: [...dirs].filter(x => x.startsWith(prefix) && !x.slice(prefix.length).includes('/')),
            };
        },
    };
    return {
        app: { vault: { adapter, getAbstractFileByPath: () => null } } as never,
        files,
        dirs,
    };
}

describe('ProjectScopedStateService', () => {
    it('migrate：版本索引/回滚历史/偏好文件一起迁移', async () => {
        const oldProject = '书A';
        const newProject = '长篇小说/书A';
        const index = `${pjVersionsDir(newProject)}/chapter/第1章/versions.json`;
        const history = pjRollbackHistoryFile(newProject);
        const { app, files } = makeApp({
            [pluginPreferenceFile(oldProject)]: '{"pref":1}',
            [pluginStylePatternsFile(oldProject)]: '{"style":1}',
            [index]: JSON.stringify({
                project: oldProject,
                sourcePath: `${oldProject}/正文`,
                versions: [{
                    project: oldProject,
                    sourcePath: `${oldProject}/正文/第1章.md`,
                    versionPath: `${oldProject}/_versions/v1.md`,
                }],
            }),
            [history]: JSON.stringify([{ project: oldProject, sourcePath: `${oldProject}/正文` }]),
        });

        const state = await new ProjectScopedStateService(app).migrate(oldProject, newProject);

        expect(state.criticalFailures).toEqual([]);
        const saved = JSON.parse(files.get(index)!);
        expect(saved.project).toBe(newProject);
        expect(saved.sourcePath).toBe(`${newProject}/正文`);
        expect(saved.versions[0].project).toBe(newProject);
        expect(saved.versions[0].sourcePath).toBe(`${newProject}/正文/第1章.md`);
        expect(saved.versions[0].versionPath).toBe(`${newProject}/_versions/v1.md`);
        expect(JSON.parse(files.get(history)!)[0].project).toBe(newProject);

        expect(files.has(pluginPreferenceFile(oldProject))).toBe(false);
        expect(files.get(pluginPreferenceFile(newProject))).toBe('{"pref":1}');
        expect(files.get(pluginStylePatternsFile(newProject))).toBe('{"style":1}');
    });

    it('purge：删除偏好/风格/Agent 会话与最近打开键', async () => {
        const project = '长篇小说/书A';
        const session = agentSessionPathFor(project);
        const spill = `${agentSpillFolderFor(project)}/a.txt`;
        const { app, files } = makeApp({
            [pluginPreferenceFile(project)]: '{}',
            [pluginStylePatternsFile(project)]: '{}',
            [session]: '{"x":1}\n',
            [spill]: 'spill',
        });
        const lastOpened: Record<string, number> = { [project]: 123, other: 9 };
        const settings = {
            getProjectLastOpened: () => lastOpened,
            setProjectLastOpened: (map: Record<string, number>) => {
                for (const key of Object.keys(lastOpened)) {
                    if (!(key in map)) delete lastOpened[key];
                }
                Object.assign(lastOpened, map);
            },
            save: async () => undefined,
        };

        await new ProjectScopedStateService(app, { settings }).purge(project);

        expect(files.has(pluginPreferenceFile(project))).toBe(false);
        expect(files.has(pluginStylePatternsFile(project))).toBe(false);
        expect(files.has(session)).toBe(false);
        expect(files.has(spill)).toBe(false);
        expect(lastOpened[project]).toBeUndefined();
        expect(lastOpened.other).toBe(9);
    });
    it('migrate：Agent 会话合并、spill 目录迁移、最近打开时间取较大值', async () => {
        const oldProject = '书A';
        const newProject = '长篇小说/书A';
        const fromSession = agentSessionPathFor(oldProject);
        const toSession = agentSessionPathFor(newProject);
        const fromSpill = `${agentSpillFolderFor(oldProject)}/log.txt`;
        const toSpill = `${agentSpillFolderFor(newProject)}/log.txt`;
        const { app, files } = makeApp({
            [fromSession]: '{"old":1}\n',
            [toSession]: '{"new":1}\n',
            [fromSpill]: 'spill',
            [`${agentSpillFolderFor(newProject)}/other.txt`]: 'existing',
        });
        const lastOpened: Record<string, number> = { [oldProject]: 5, [newProject]: 3, other: 9 };
        const settings = {
            getProjectLastOpened: () => lastOpened,
            setProjectLastOpened: (map: Record<string, number>) => {
                for (const key of Object.keys(lastOpened)) {
                    if (!(key in map)) delete lastOpened[key];
                }
                Object.assign(lastOpened, map);
            },
            save: async () => undefined,
        };

        await new ProjectScopedStateService(app, { settings }).migrate(oldProject, newProject);

        expect(files.has(fromSession)).toBe(false);
        expect(files.get(toSession)).toContain('"old":1');
        expect(files.get(toSession)).toContain('"new":1');
        expect(files.has(fromSpill)).toBe(false);
        expect(files.get(toSpill)).toBe('spill');
        expect(lastOpened[newProject]).toBe(5);
        expect(lastOpened[oldProject]).toBeUndefined();
        expect(lastOpened.other).toBe(9);
    });

    it('purge：运行时缓存/统计/销毁回调都收到项目名', async () => {
        const project = '长篇小说/书A';
        const { app } = makeApp();
        const calls: string[] = [];
        const settings = {
            getProjectLastOpened: () => ({}),
            setProjectLastOpened: () => undefined,
            save: async () => undefined,
        };

        await new ProjectScopedStateService(app, {
            settings,
            runtime: {
                removeWritingStats: (p) => { calls.push(`stats:${p}`); },
                disposeProject: (p) => { calls.push(`dispose:${p}`); },
                forgetStyleLearner: (p) => { calls.push(`style:${p}`); },
                forgetContextCache: (p) => { calls.push(`context:${p}`); },
                forgetProjectMode: (p) => { calls.push(`mode:${p}`); },
                forgetProjectIndex: (p) => { calls.push(`index:${p}`); },
                evictFingerprintLibrary: (p) => { calls.push(`fingerprint:${p}`); },
                onDeleted: (p) => { calls.push(`deleted:${p}`); },
                forgetCanonVectors: async (p) => { calls.push(`canon:${p}`); },
            },
        }).purge(project);

        expect(calls.sort()).toEqual([
            `canon:${project}`,
            `context:${project}`,
            `deleted:${project}`,
            `dispose:${project}`,
            `fingerprint:${project}`,
            `index:${project}`,
            `mode:${project}`,
            `stats:${project}`,
            `style:${project}`,
        ].sort());
    });

    it('migrate：canon 向量按旧项目路径清理（项目目录已改名）', async () => {
        const oldProject = '书A';
        const newProject = '长篇小说/书A';
        const { app } = makeApp();
        const calls: string[] = [];

        await new ProjectScopedStateService(app, {
            runtime: {
                forgetCanonVectors: async (p) => { calls.push(`canon:${p}`); },
            },
        }).migrate(oldProject, newProject);

        expect(calls).toEqual([`canon:${oldProject}`]);
    });

    it('migrate：改名为同前缀名称（书A → 书A2）时会话附件路径不被级联重写', async () => {
        const oldProject = '长篇小说/书A';
        const newProject = '长篇小说/书A2';
        const fromSession = agentSessionPathFor(oldProject);
        const toSession = agentSessionPathFor(newProject);
        const attachment = `${agentAttachmentFolderFor(oldProject)}/1.png`;
        const legacy = `${legacyAgentAttachmentFolderFor(oldProject)}/old.png`;
        const snapshot = {
            version: 1,
            title: 't',
            events: [{ type: 'user_message', text: `【图片附件】\n- ${attachment}\n- ${legacy}` }],
            callSeq: 1,
            memory: {},
            plan: [],
            updatedAt: 1,
            context: { projects: [oldProject], activeProject: oldProject },
        };
        const { app, files } = makeApp({ [fromSession]: `${JSON.stringify(snapshot)}\n` });

        await new ProjectScopedStateService(app).migrate(oldProject, newProject);

        const saved = files.get(toSession);
        expect(saved).toBeTruthy();
        const lines = String(saved).trim().split('\n');
        const parsed = JSON.parse(lines[lines.length - 1]);
        expect(parsed.context).toEqual({ projects: [newProject], activeProject: newProject });
        expect(parsed.events[0].text).toContain(`${agentAttachmentFolderFor(newProject)}/1.png`);
        expect(parsed.events[0].text).toContain(`${legacyAgentAttachmentFolderFor(newProject)}/old.png`);
        expect(parsed.events[0].text).not.toContain('书A22');
    });
});
