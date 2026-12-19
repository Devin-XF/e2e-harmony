/**
 * `@e2e-dev/harmony` public surface: the `harmony()` engine factory, the
 * types of what it adds to `context`, and `test`, `describe`, and the hooks
 * typed with it. `expect`, `credentials`, and `secrets` still come from
 * `e2e`. Without `e2e` installed, `harmony()` still loads and `test` throws
 * when used.
 */

import type { ContextFixtures } from 'e2e';
import type { HarmonyContext } from './fixtures.ts';
import { runnerTest } from './runner-test.ts';

export type HarmonyFixtures = ContextFixtures<HarmonyContext, false>;

export * from './engine-entry.ts';
/** The engine factory as the default export: what `e2e mcp` calls when `open_session` names this package as its `engine`. */
export { default } from './engine-entry.ts';

/** The runner's `test` with this engine's `app`, `context`, and `screen`. */
export const test = runnerTest().extend<HarmonyFixtures>();

/** `describe` and the hooks, the same functions as `test.describe` and `test.beforeEach`, typed with this engine's `context`. */
export const { describe, beforeEach, afterEach, beforeAll, afterAll } = test;
