declare module 'claude-code' {
  interface PluginState {
    'token-saver': { tick: Shaped<number>; detailScope: Shaped<string> }
  }
}
