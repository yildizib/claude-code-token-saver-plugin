export type Summary = {
  truncations: number; grossChars: number; spillReadChars: number;
  readBlocks: number; avoidedChars: number; nudges: number; budgetWarns: number;
  sessions: number; grossTokens: number; readBackTokens: number;
  truncationNetTokens: number; blockedReadTokens: number; totalNetTokens: number;
};
export function parseLog(text: string): Record<string, any>[];
export function summarize(entries: Record<string, any>[]): Summary;
export function scopes(
  entries: Record<string, any>[],
  ids: { session?: string; project?: string },
): { session: Summary; project: Summary; global: Summary };
export function formatTokens(n: number): string;

export type Totals = { input: number; cacheCreate: number; cacheRead: number; output: number; turns: number };
export type UsageCache = { files: Record<string, any>; updatedAt?: string; complete?: boolean };
export type ScopeWithUsage = Summary & { usage: Totals; newInputTokens: number; percentSaved: number };
export function usageTotals(cache: UsageCache, filter: (entry: any) => boolean): Totals;
export function encodeProject(dir: string): string;
export function withUsage(
  scopeSummaries: { session: Summary; project: Summary; global: Summary },
  cache: UsageCache,
  ids: { session?: string; project?: string },
): { session: ScopeWithUsage; project: ScopeWithUsage; global: ScopeWithUsage };
export function formatPercent(p: number): string;
