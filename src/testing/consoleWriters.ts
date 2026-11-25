// Test helper: every console writer, as `src/log/safeLog.test.ts` lists them, so a test that says
// nothing reached the console also sees `dir`, `table`, `trace` and the rest (PR #32 review
// round 2, should fix: the worker tests spied on five methods only). Only the names live here: the
// lint rule lets test files, not this module, touch the console, so each test spies itself.
export const CONSOLE_WRITERS = [
  'error',
  'log',
  'warn',
  'info',
  'debug',
  'trace',
  'dir',
  'dirxml',
  'table',
  'assert',
  'group',
  'groupCollapsed',
  'groupEnd',
  'count',
  'countReset',
  'time',
  'timeLog',
  'timeEnd',
  'clear',
] as const;
