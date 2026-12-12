// Vitest setup file for instrumented MC/DC runs. Registered by vitest.config.ts
// only when MCDC=1, before any instrumented src module can execute.

import { installMcdcRecorder } from "./runtime.ts";

installMcdcRecorder();
