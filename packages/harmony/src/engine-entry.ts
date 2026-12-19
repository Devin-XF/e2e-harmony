/**
 * `@e2e-dev/harmony/engine`: the `harmony()` factory and its types, without
 * `test`, so a program that drives a HarmonyOS app with `@e2e-dev/core`
 * never loads the test runner. The main entry re-exports all of it beside
 * `test`.
 */

export { harmony } from './engine.ts';
export type { HarmonyEngine, HarmonyHandle } from './engine.ts';
/** The engine factory again, as the default export: what `e2e mcp` calls when `open_session` names this package as its `engine`. */
export { harmony as default } from './engine.ts';
export type { HarmonyOptions } from './options.ts';
export type { HarmonyContext, HarmonyExtension, HarmonyMetadata, HarmonyKeyboard, HarmonyScreen } from './fixtures.ts';
export type { HarmonyApp } from './app.ts';
