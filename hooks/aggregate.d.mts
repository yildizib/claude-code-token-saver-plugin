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
