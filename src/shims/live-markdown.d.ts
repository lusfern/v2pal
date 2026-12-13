declare global {
  // React Native / Hermes provides `global` at runtime; live-markdown's `src/MarkdownTextInput.tsx` references it directly.
  var global: typeof globalThis;
}

export {};
