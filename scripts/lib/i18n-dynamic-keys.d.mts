/** i18n-dynamic-keys.d.mts — 供 TS 测试引用的类型声明 */
export const I18N_KEY_OWNERS: readonly string[];

export const DYNAMIC_T_KINDS: readonly string[];

export const DYNAMIC_T_OK_MARKER: string;

export function extractDynamicI18nKeys(source: string): Array<{ owner: string; key: string }>;

export function extractTemplateI18nKeys(
    source: string,
): Array<{ parts: string[]; raw: string }>;

export function matchesTemplateKey(key: string, parts: readonly string[]): boolean;

export function extractTernaryI18nKeys(source: string): string[];

export function findUnknownDynamicKeys(
    files: ReadonlyArray<{ path: string; source: string }>,
    knownKeys: ReadonlySet<string>,
): Array<{ path: string; owner: string; key: string }>;

export interface DynamicTCallSite {
    kind: string;
    line: number;
    text: string;
    owner?: string;
    mapName?: string;
    helperName?: string;
    parts?: string[];
    keys?: string[];
    raw?: string;
    reason?: string;
}

export function classifyDynamicTCalls(source: string, fileName?: string): DynamicTCallSite[];

export function extractStringKeyMaps(
    source: string,
): Array<{ name: string; values: string[]; line: number }>;

export function extractReturnedStringLiterals(source: string, functionName: string): string[];

export function analyzeDynamicTCallSites(
    files: ReadonlyArray<{ path: string; source: string }>,
    knownKeys: ReadonlySet<string>,
): {
    sites: Array<DynamicTCallSite & { path: string }>;
    verified: number;
    annotated: number;
    unresolved: Array<{ path: string; line: number; text: string }>;
    missingKeys: Array<{ path: string; line: number; key: string; via: string }>;
};
