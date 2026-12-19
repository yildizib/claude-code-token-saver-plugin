export type Summary = {
  compressions: number; truncations: number; grossChars: number; losslessChars: number; spillReadChars: number;
  byMethod: Record<string, { count: number; chars: number }>;
  byTool: Record<string, { calls: number; seenChars: number; savedChars: number; repeats: number }>;
  repeats: number; repeatChars: number; fingerprinted: number; repeatTokens: number; repeatPercent: number | null;
  toolCalls: number; seenChars: number; sentChars: number; toolSavedChars: number;
  recent: { ts?: string; tool?: string; seenChars: number; sentChars: number; methods: string[]; spill?: string }[];
  readBlocks: number; avoidedChars: number; nudges: number; budgetWarns: number; sessions: number;
  grossTokens: number; readBackTokens: number; truncationNetTokens: number;
  autoCompacts: number; autoCompactWarns: number; blockedReadTokens: number; totalNetTokens: number; seenTokens: number; sentTokens: number;
  outputReducedPercent: number | null;
  methods: { method: string; count: number; tokens: number }[];
};
export function parseLog(text: string): Record<string, any>[];
export function summarize(entries: Record<string, any>[]): Summary;
export function scopes(
  entries: Record<string, any>[],
  ids: { session?: string; project?: string },
): { session: Summary; project: Summary; global: Summary };
export function formatTokens(n: number): string;

export type Totals = { input: number; cacheCreate: number; cacheRead: number; output: number; turns: number };
export type UsageCache = { files: Record<string, any>; activeSince?: string; updatedAt?: string; complete?: boolean };
export type ScopeWithUsage = Summary & {
  usage: Totals; newInputTokens: number; percentSaved: number | null; contextTokens: number | null;
};
export function usageTotals(cache: UsageCache, filter: (entry: any) => boolean): Totals;
export function encodeProject(dir: string): string;
export function withUsage(
  scopeSummaries: { session: Summary; project: Summary; global: Summary },
  cache: UsageCache,
  ids: { session?: string; project?: string },
): { session: ScopeWithUsage; project: ScopeWithUsage; global: ScopeWithUsage };
export function formatPercent(p: number | null): string;
export function bar(percent: number, width?: number): string;
export function methodLabel(m: string): string;
export function sizeChange(seenChars: number, sentChars: number): string;
export function topEvents(s: Summary, n?: number): Summary['recent'];
export function renderScope(title: string, x: ScopeWithUsage): string[];
export function renderReport(s: { session: ScopeWithUsage; project: ScopeWithUsage; global: ScopeWithUsage }, opts?: { projectName?: string }): string;
