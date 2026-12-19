export type ContextConfig = { enabled: boolean; threshold: number; mode: 'compact' | 'warn' };
export type ContextState = { armed: boolean; lastAt: number };
export const DEFAULTS: ContextConfig;
export const COOLDOWN_MS: number;
export const REARM_BELOW: number;
export const COMPACT_INSTRUCTIONS: string;
export function parseConfig(text: string | undefined, envValue?: string | null): ContextConfig;
export function decide(
  percent: number | undefined,
  cfg: ContextConfig,
  st: ContextState,
  now: number,
): { action: 'none' | 'warn' | 'compact'; state: ContextState };
