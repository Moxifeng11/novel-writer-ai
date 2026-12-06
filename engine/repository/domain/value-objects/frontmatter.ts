/**
 * domain/value-objects/frontmatter.ts — Frontmatter 值对象
 *
 * 封装 frontmatter 数据的统一访问和操作。
 */

/**
 * Frontmatter 值对象
 * 不可变，封装 frontmatter 数据的安全访问
 */
export class Frontmatter {
    private readonly data: Record<string, unknown>;

    private constructor(data: Record<string, unknown>) {
        this.data = { ...data };
    }

    /**
     * 创建空 Frontmatter
     *
      * @returns Frontmatter 实例
     */
    static empty(): Frontmatter {
        return new Frontmatter({});
    }

    /**
     * 从普通对象创建
     *
     * @param data - 数据
      * @returns Frontmatter 实例
     */
    static from(data: Record<string, unknown> | undefined | null): Frontmatter {
        return new Frontmatter(data || {});
    }

    /**
     * 获取指定字段的值
     * @param key - 键
     * @param defaultValue - 默认值
      * @returns T 实例
     */
    get<T = unknown>(key: string, defaultValue?: T): T {
        const value = this.data[key];
        return value !== undefined ? (value as T) : (defaultValue as T);
    }

    /**
     * 检查字段是否存在
     * @param key - 键
     * @returns 是否成功
     */
    has(key: string): boolean {
        return key in this.data;
    }

    /**
     * 设置字段值，返回新的 Frontmatter 实例（不可变）
     * @param key - 键
     * @param value - 值
      * @returns Frontmatter 实例
     */
    set(key: string, value: unknown): Frontmatter {
        const newData = { ...this.data };
        if (value === undefined) {
            delete newData[key];
        } else {
            newData[key] = value;
        }
        return new Frontmatter(newData);
    }

    /**
     * 合并多个字段，返回新的 Frontmatter 实例
     * @param patch - 补丁
      * @returns Frontmatter 实例
     */
    merge(patch: Record<string, unknown>): Frontmatter {
        const newData = { ...this.data };
        for (const [key, value] of Object.entries(patch)) {
            if (value === undefined) {
                delete newData[key];
            } else {
                newData[key] = value;
            }
        }
        return new Frontmatter(newData);
    }

    /**
     * 删除字段，返回新的 Frontmatter 实例
     * @param key - 键
      * @returns Frontmatter 实例
     */
    remove(key: string): Frontmatter {
        const newData = { ...this.data };
        delete newData[key];
        return new Frontmatter(newData);
    }

    /**
     * 获取所有 keys
     * @returns 结果数组
     */
    keys(): string[] {
        return Object.keys(this.data);
    }

    /**
     * 获取所有 values
     * @returns 结果数组
     */
    values(): unknown[] {
        return Object.values(this.data);
    }

    /**
     * 获取所有 entries
     * @returns 结果数组
     */
    entries(): [string, unknown][] {
        return Object.entries(this.data);
    }

    /**
     * 转换为普通对象（深拷贝）
     * @returns 映射结果
     */
    toObject(): Record<string, unknown> {
        return { ...this.data };
    }

    /**
     * 是否为空
     * @returns 是否成功
     */
    isEmpty(): boolean {
        return Object.keys(this.data).length === 0;
    }

    /**
     * 字段数量
     * @returns 数值结果
     */
    size(): number {
        return Object.keys(this.data).length;
    }

    /**
     * 以字符串数组形式获取 tags 字段
     *
     * 缺陷 116：真实项目里出现过 `tags: [[[[人物, nw/实体/人物]]]]`（四层嵌套），
     * 原因是某条写入路径把「已经是字符串的 tags」又当作数组元素包了一层，
     * 反复写入后层层累积。这类坏值会让 `getTags()` 返回嵌套数组，
     * 所有依赖标签的扫描（实体归类、看板生成、wiki-link 迁移）全部失效。
     *
     * 这里做**读侧自愈**：递归展平任意深度的嵌套数组、按逗号切分字符串、
     * 丢掉方括号与引号等 YAML 残留字符，保证调用方永远拿到扁平字符串数组。
     *
     * @returns 结果数组（已去重、已去空）
     */
    getTags(): string[] {
        const raw = this.data['tags'];
        if (!raw) return [];
        const flat: string[] = [];
        const pushValue = (value: unknown): void => {
            if (value === null || value === undefined) return;
            if (Array.isArray(value)) {
                for (const item of value) pushValue(item);
                return;
            }
            if (typeof value === 'object') return;
            let text = String(value).trim();
            if (!text) return;
            // 字符串可能是 YAML 数组字面量：`["人物", "nw/实体/人物"]`
            if (/^\[[\s\S]*\]$/.test(text)) {
                try {
                    const parsed = JSON.parse(text);
                    if (Array.isArray(parsed)) { pushValue(parsed); return; }
                } catch (e) { // silent-ok: 非严格 JSON 时回退到逗号切分
                    void e;
                }
            }
            text = text.replace(/^\[|\]$/g, '').trim();
            if (!text) return;
            for (const part of text.split(',')) {
                const tag = part.trim().replace(/^["']|["']$/g, '').trim();
                if (tag) flat.push(tag);
            }
        };
        pushValue(raw);
        // 去重但保留首次出现顺序
        return Array.from(new Set(flat));
    }

    /**
     * 等值比较
     * @param other - 另一侧值
     * @returns 是否成功
     */
    equals(other: Frontmatter): boolean {
        const keys1 = Object.keys(this.data).sort();
        const keys2 = Object.keys(other.data).sort();
        if (keys1.length !== keys2.length) return false;
        for (let i = 0; i < keys1.length; i++) {
            if (keys1[i] !== keys2[i]) return false;
            if (this.data[keys1[i]] !== other.data[keys2[i]]) return false;
        }
        return true;
    }

    /**
     * 转换为JSON。
     * @returns 映射结果
     */
    toJSON(): Record<string, unknown> {
        return { ...this.data };
    }
}
