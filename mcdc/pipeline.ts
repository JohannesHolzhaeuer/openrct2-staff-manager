// Shared extraction/instrumentation surface. Kept in its own module so the
// Vitest plugin can lazy-import it (and with it the native oxc-parser) only
// when instrumentation is actually enabled.

export { extractDecisions, stripBom } from "./extract.ts";
export { instrumentSource } from "./transform.ts";
export type { McdcDecision, McdcDecisionKind, McdcSpan } from "./extract.ts";
