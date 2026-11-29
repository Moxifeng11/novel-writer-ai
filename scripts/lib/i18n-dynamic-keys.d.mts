/** i18n-dynamic-keys.d.mts — 供 TS 测试引用的类型声明 */
export const I18N_KEY_OWNERS: readonly string[];

export function extractDynamicI18nKeys(source: string): Array<{ owner: string; key: string }>;

export function findUnknownDynamicKeys(
    files: ReadonlyArray<{ path: string; source: string }>,
    knownKeys: ReadonlySet<string>,
): Array<{ path: string; owner: string; key: string }>;
