// The engine sidecar ships for macOS only. Read at call time so tests can mock it.
export const hasLocalAi = () => /Mac/.test(navigator.platform);
