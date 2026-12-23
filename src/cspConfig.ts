/**
 * Must be imported before any module that builds Zod schemas (ES imports are hoisted),
 * so Zod v4 skips its `new Function` JIT probe and emits zero CSP violations.
 */
import { z } from 'zod';

z.config({ jitless: true });
