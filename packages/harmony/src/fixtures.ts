/** What a `harmony()` target adds to a test, as types only. */

import type { ActionOptions, App, Keyboard, Screen } from '@e2e-dev/core';
import type { EngineExtensionOf, ContextBase } from '@e2e-dev/core/engine';

/** What `context.metadata` reads on a HarmonyOS target. */
export interface HarmonyMetadata {
  /** The device's product name, such as `HUAWEI Mate X5`. */
  readonly device: string;
  /** The system version and API level, such as `OpenHarmony-6.1.0.115 (API 23)`. */
  readonly os: string;
  /** The bundle name of the app under test. */
  readonly bundleName: string;
  /** The `hdc` version and the display it drives, such as `Ver: 3.2.0d, 1080x2504 px at 3.125`. */
  readonly hdc: string;
}

/** The keyboard of a HarmonyOS screen: core's, the soft keyboard's dismissal, and whether it shows. */
export interface HarmonyKeyboard extends Keyboard {
  /** Hides the soft keyboard. A device with none showing sends nothing. */
  dismiss(options?: ActionOptions): Promise<void>;
  /** Whether the device's soft keyboard is on screen, read from a fresh dump of the layout. */
  isShown(): Promise<boolean>;
}

/** A HarmonyOS screen: core's screen, with the device keyboard. */
export interface HarmonyScreen extends Screen {
  readonly keyboard: HarmonyKeyboard;
}

/** What `app` does on a HarmonyOS target beside `open` and `close`. */
export interface HarmonyAppMembers {
  /**
   * Installs a package over the app under test: `path` names a `.hap` or
   * `.app` on the host, relative to the project root, and defaults to the
   * target's `appPath`. The app is closed first.
   */
  install(path?: string): Promise<void>;
  /** Runs one command on the device, as `hdc shell` does, and returns what it printed. */
  shell(command: string): Promise<string>;
}

/** A HarmonyOS test's `context`: the app, launched with `app.open()` and stopped with `app.close()`. */
export interface HarmonyContext extends ContextBase<'harmonyos', HarmonyMetadata> {
  readonly screen: HarmonyScreen;
  readonly app: App & HarmonyAppMembers;
}

/** A HarmonyOS target adds device metadata, the device keyboard, and app members to core's context. */
export type HarmonyExtension = EngineExtensionOf<HarmonyContext, false>;
