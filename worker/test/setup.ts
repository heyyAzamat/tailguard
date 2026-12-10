// Vitest resolves @solana/assertions' browser build, which requires isSecureContext.
// The deployed bundle uses the `workerd` build (no such check), so emulate it here.
if (!('isSecureContext' in globalThis)) Object.defineProperty(globalThis, 'isSecureContext', { value: true })
