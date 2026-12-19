// Pure decision logic for the context auto-action, so it can be tested without the engine.
// The panel module (register.tsx) reads the context fill and acts on the decision.

export const DEFAULTS = { enabled: true, threshold: 70, mode: 'compact' };
export const COOLDOWN_MS = 5 * 60 * 1000;
export const REARM_BELOW = 10; // percentage points under the threshold before it may fire again

/** What the summary must keep when we compact on the user's behalf. */
export const COMPACT_INSTRUCTIONS =
  'Keep, concisely and specifically: the user\'s current goal and any acceptance criteria; the files created or changed ' +
  'and why; decisions made and the reasons; commands that failed and what was learned; unfinished steps and the very ' +
  'next action; the exact text of any instruction the user gave about how to work (such as approval before commit or push). ' +
  'Drop raw tool output that is no longer needed.';

/** Settings text (settings.json) and the TOKEN_SAVER_CONTEXT env value -> config. */
export function parseConfig(text, envValue) {
  let c = {};
  try {
    const s = JSON.parse(text || '{}');
    if (s && typeof s.context === 'object' && s.context) c = s.context;
  } catch {
    /* defaults */
  }
  const threshold =
    Number.isFinite(c.threshold) && c.threshold >= 30 && c.threshold <= 95 ? c.threshold : DEFAULTS.threshold;
  let enabled = c.enabled === undefined ? DEFAULTS.enabled : !!c.enabled;
  if (envValue !== undefined && envValue !== null && envValue !== '') {
    enabled = !(envValue === '0' || String(envValue).toLowerCase() === 'false');
  }
  return { enabled, threshold, mode: c.mode === 'warn' ? 'warn' : DEFAULTS.mode };
}

/**
 * @param percent whole percentage of the window the last response was answered over
 * @param st {armed: boolean, lastAt: number}
 * @returns {{action: 'none'|'warn'|'compact', state: {armed: boolean, lastAt: number}}}
 */
export function decide(percent, cfg, st, now) {
  const state = { armed: st.armed, lastAt: st.lastAt };
  if (typeof percent !== 'number' || !Number.isFinite(percent)) return { action: 'none', state };
  if (percent < cfg.threshold - REARM_BELOW) state.armed = true;
  if (!cfg.enabled || !state.armed || percent < cfg.threshold || now - state.lastAt < COOLDOWN_MS) {
    return { action: 'none', state };
  }
  state.armed = false;
  state.lastAt = now;
  return { action: cfg.mode, state };
}
