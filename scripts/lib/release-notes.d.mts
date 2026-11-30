/** release-notes.mjs 的类型声明（供单测与 CLI 共用） */

export function stripDraftHeader(nextBody: string): string;

export function mergeNextIntoChangelog(
    changelog: string,
    version: string,
    date: string,
    nextBody: string,
): { changelog: string; section: string };

export function renderReleaseNote(version: string, date: string, nextBody: string): string;

export function hasVersionSection(changelog: string, version: string): boolean;
