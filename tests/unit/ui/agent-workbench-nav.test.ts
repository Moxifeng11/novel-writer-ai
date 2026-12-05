/**
 * agent-workbench-nav.test.ts — 工作台项目导航的键盘/读屏可访问性（AR61）
 *
 * 缺陷：左栏分组折叠头、项目卡与输入条项目 chip 都是 `createDiv` + `click`，
 * 没有 role/tabindex/keydown；键盘用户 Tab 不到、Enter/Space 无反应，读屏器
 * 只读成普通文本。chip 打开的原生菜单走 `showAtMouseEvent`，键盘触发时
 * clientX/Y 为 0，菜单会开在窗口左上角 (0,0)。
 *
 * 这里挂真实 AgentWorkbenchView（假 DOM + 桩项目目录），锁住修复后的契约：
 * 卡片/分组头/chip 可聚焦、Enter/Space 等价点击、折叠态可读、菜单锚定 chip。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeEl, stubDocument } from './support/fake-dom';
import { Menu } from 'obsidian';

vi.mock('@/main', () => ({ default: class NovelWriterPlugin {} }));
vi.mock('@/shared/project-catalog', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/shared/project-catalog')>();
    return {
        ...actual,
        listProjectIds: () => ['长篇小说/甲', '短篇小说/乙', '剧本/丙'],
    };
});
vi.mock('@/shared/project-mode', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/shared/project-mode')>();
    return {
        ...actual,
        resolveProjectMode: async (_app: unknown, project: string) => (
            project.startsWith('长篇小说') ? 'long'
                : project.startsWith('短篇小说') ? 'short'
                    : 'script'
        ),
    };
});

import { AgentWorkbenchView } from '@/ui/agent-workbench-view';

/** 视图只需要 settings 与少量 provider 方法（构造/渲染期会读） */
function pluginStub() {
    return {
        settings: {
            apiEndpoint: '',
            defaultModel: 'mock-model',
            flashModel: 'mock-model',
            proModel: 'mock-model',
            customProviderName: '自定义',
            availableModels: ['mock-model'],
            thinkingIntensity: 35,
        },
        getActiveProject: () => '',
        getCurrentProviderId: () => null,
        getEnabledProviders: () => [],
        getAllProviders: () => [],
        switchProviderByEndpoint: () => false,
        updateModelLimitsFromModel: () => undefined,
        saveSettings: async () => undefined,
        updateStatusBarText: () => undefined,
        refreshFullWriterContextPanel: () => undefined,
    };
}

type ViewInternals = {
    projectListEl: HTMLElement | null;
    activeProject: string;
    collapsedGroups: Set<string>;
    setActiveProject: (project: string) => Promise<void>;
    submit: (text: string, source?: string) => Promise<void>;
    refreshProjectList: () => Promise<void>;
    renderCenter: (container: HTMLElement) => void;
};

function mount(): { view: AgentWorkbenchView; internals: ViewInternals; calls: {
    setActiveProject: ReturnType<typeof vi.fn>;
    submit: ReturnType<typeof vi.fn>;
} } {
    const view = new AgentWorkbenchView({} as never, pluginStub() as never);
    const internals = view as unknown as ViewInternals;
    const calls = {
        setActiveProject: vi.fn(async () => undefined),
        submit: vi.fn(async () => undefined),
    };
    internals.setActiveProject = calls.setActiveProject as unknown as ViewInternals['setActiveProject'];
    internals.submit = calls.submit as unknown as ViewInternals['submit'];
    return { view, internals, calls };
}

async function renderProjects(internals: ViewInternals): Promise<FakeEl> {
    const root = new FakeEl('div');
    internals.projectListEl = root as unknown as HTMLElement;
    await internals.refreshProjectList();
    return root;
}

/** 等待键盘处理里 `void (async () => …)()` 的微任务完成 */
async function flush(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
}

beforeEach(() => {
    stubDocument();
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe('工作台项目导航可访问性（AR61）', () => {
    it('分组头与项目卡进入 Tab 序列，Enter 等价点击折叠/选项目', async () => {
        const { internals, calls } = mount();
        internals.activeProject = '长篇小说/甲';
        const root = await renderProjects(internals);

        const headers = root.findAll('nw-awb-type-header');
        expect(headers).toHaveLength(3);
        for (const header of headers) {
            expect(header.getAttribute('role')).toBe('button');
            expect(header.getAttribute('tabindex')).toBe('0');
            expect(header.getAttribute('aria-expanded')).toBe('true');
        }

        const cards = root.findAll('nw-awb-project-card');
        expect(cards).toHaveLength(3);
        for (const card of cards) {
            expect(card.getAttribute('role')).toBe('button');
            expect(card.getAttribute('tabindex')).toBe('0');
        }
        expect(cards[0].getAttribute('aria-current')).toBe('true');
        expect(cards[1].getAttribute('aria-current')).toBeNull();

        // Enter 选中项目（卡片动作 = setActiveProject + submit）
        cards[1].dispatch('keydown', { key: 'Enter' });
        await flush();
        expect(calls.setActiveProject).toHaveBeenCalledWith('短篇小说/乙');
        expect(calls.submit).toHaveBeenCalledTimes(1);

        // Space 同样等价点击
        cards[2].dispatch('keydown', { key: ' ' });
        await flush();
        expect(calls.setActiveProject).toHaveBeenCalledWith('剧本/丙');
        expect(calls.submit).toHaveBeenCalledTimes(2);
    });

    it('分组头 Enter/Space 折叠展开并同步 aria-expanded', async () => {
        const { internals } = mount();
        const root = await renderProjects(internals);
        const headers = root.findAll('nw-awb-type-header');
        const cardContainers = root.findAll('nw-awb-type-cards');

        headers[0].dispatch('keydown', { key: 'Enter' });
        expect(cardContainers[0].classList.contains('nw-awb-collapsed')).toBe(true);
        expect(headers[0].getAttribute('aria-expanded')).toBe('false');
        expect(internals.collapsedGroups.has('long')).toBe(true);

        headers[0].dispatch('keydown', { key: ' ' });
        expect(cardContainers[0].classList.contains('nw-awb-collapsed')).toBe(false);
        expect(headers[0].getAttribute('aria-expanded')).toBe('true');
        expect(internals.collapsedGroups.has('long')).toBe(false);
    });

    it('项目卡激活后列表重渲染，把焦点还给同一项目卡', async () => {
        const { internals } = mount();
        internals.activeProject = '长篇小说/甲';
        const root = await renderProjects(internals);
        const cards = root.findAll('nw-awb-project-card');
        expect(cards[0].getAttribute('data-project')).toBe('长篇小说/甲');
        expect(cards[1].getAttribute('data-project')).toBe('短篇小说/乙');

        const focused: FakeEl[] = [];
        vi.spyOn(FakeEl.prototype, 'focus').mockImplementation(function (this: FakeEl) {
            focused.push(this);
            return this;
        });
        // 模拟键盘激活后焦点仍停在旧卡片上，随后列表重建
        (root as unknown as { ownerDocument?: { activeElement: FakeEl | null } }).ownerDocument = {
            activeElement: cards[0],
        };
        await internals.refreshProjectList();

        const rebuilt = root.findAll('nw-awb-project-card');
        expect(rebuilt).toHaveLength(cards.length);
        expect(focused.length).toBeGreaterThan(0);
        expect(focused[focused.length - 1].getAttribute('data-project')).toBe('长篇小说/甲');
    });

    it('焦点在列表外时刷新项目列表不抢焦点', async () => {
        const { internals } = mount();
        const root = await renderProjects(internals);
        const focused: FakeEl[] = [];
        vi.spyOn(FakeEl.prototype, 'focus').mockImplementation(function (this: FakeEl) {
            focused.push(this);
            return this;
        });
        (root as unknown as { ownerDocument?: { activeElement: FakeEl | null } }).ownerDocument = {
            activeElement: new FakeEl('textarea'),
        };
        await internals.refreshProjectList();
        expect(focused).toHaveLength(0);
    });

    it('输入条项目 chip 可聚焦，Enter 打开菜单并锚定到 chip 下方（不是 0,0）', () => {
        const { internals } = mount();
        const center = new FakeEl('div');
        internals.renderCenter(center as unknown as HTMLElement);

        const chip = center.findAll('nw-awb-chip-project')[0];
        expect(chip).toBeTruthy();
        expect(chip.getAttribute('role')).toBe('button');
        expect(chip.getAttribute('tabindex')).toBe('0');
        expect(chip.getAttribute('aria-haspopup')).toBe('menu');
        expect(chip.getAttribute('aria-label')).toBeTruthy();

        chip.getBoundingClientRect = () => ({
            left: 40, top: 100, width: 120, height: 24,
            right: 160, bottom: 124, x: 40, y: 100,
            toJSON: () => ({}),
        }) as DOMRect;

        const shownAtPosition = vi.spyOn(Menu.prototype, 'showAtPosition');
        const shownAtMouse = vi.spyOn(Menu.prototype, 'showAtMouseEvent');

        chip.dispatch('keydown', { key: 'Enter' });

        expect(shownAtMouse).not.toHaveBeenCalled();
        expect(shownAtPosition).toHaveBeenCalledTimes(1);
        expect(shownAtPosition.mock.calls[0][0]).toEqual({ x: 40, y: 124 });
    });

    it('chip 鼠标点击仍跟随鼠标位置打开（未破坏原交互）', () => {
        const { internals } = mount();
        const center = new FakeEl('div');
        internals.renderCenter(center as unknown as HTMLElement);

        const chip = center.findAll('nw-awb-chip-project')[0];
        const shownAtPosition = vi.spyOn(Menu.prototype, 'showAtPosition');
        const shownAtMouse = vi.spyOn(Menu.prototype, 'showAtMouseEvent');

        const mouseEvt = { type: 'click', detail: 1, clientX: 12, clientY: 34 };
        chip.dispatch('click', mouseEvt);

        expect(shownAtMouse).toHaveBeenCalledTimes(1);
        expect(shownAtMouse.mock.calls[0][0]).toMatchObject({ type: 'click', clientX: 12, clientY: 34 });
        expect(shownAtPosition).not.toHaveBeenCalled();
    });

    it('读屏器合成 click（detail=0）同样锚定 chip，不开到 (0,0)', () => {
        const { internals } = mount();
        const center = new FakeEl('div');
        internals.renderCenter(center as unknown as HTMLElement);

        const chip = center.findAll('nw-awb-chip-project')[0];
        chip.getBoundingClientRect = () => ({
            left: 40, top: 100, width: 120, height: 24,
            right: 160, bottom: 124, x: 40, y: 100,
            toJSON: () => ({}),
        }) as DOMRect;

        const shownAtPosition = vi.spyOn(Menu.prototype, 'showAtPosition');
        const shownAtMouse = vi.spyOn(Menu.prototype, 'showAtMouseEvent');

        // 读屏器/程序化激活：没有真实指针坐标
        chip.dispatch('click', { type: 'click', detail: 0, clientX: 0, clientY: 0 });

        expect(shownAtMouse).not.toHaveBeenCalled();
        expect(shownAtPosition).toHaveBeenCalledTimes(1);
        expect(shownAtPosition.mock.calls[0][0]).toEqual({ x: 40, y: 124 });
    });
});
