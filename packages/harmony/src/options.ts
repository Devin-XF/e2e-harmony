/**
 * What the HarmonyOS engine is given: how it reaches the device and how it
 * reads it. The app under test is the target's `app` (`bundleId`,
 * `appPath`, `linkBase`, `launchArguments`); these options only say how the
 * engine drives it.
 */

import { ConfigurationError, rejectUnknownKeys } from '@e2e-dev/core/engine';

/** How the engine finds `hdc`, unless the target's `app.deviceId` or this option names a device. */
export interface HarmonyOptions {
  /**
   * The `hdc` executable: a name on `PATH` or a path. Defaults to
   * `HDC_PATH` from the environment, else `hdc`.
   */
  readonly hdc?: string | undefined;
  /**
   * The device to drive, as `hdc list targets` names it (the UDID of a
   * real device). Omitted, each connected device serves one runtime, and a
   * target with several connected needs `app.deviceId` or this option to
   * say which.
   */
  readonly device?: string | undefined;
  /**
   * How long the engine waits after an action the agent took before the
   * agent observes again, in milliseconds; `false` skips the wait. A
   * test's own steps never wait: `expect` polls their outcome. Default
   * 150, as on the other engines: a read of the screen takes over a second, by which
   * time a transition has ended.
   */
  readonly settle?: number | false | undefined;
  /**
   * The most nodes one observation lists, from 50 to 10,000. A screen with
   * more is cut at it and read as truncated. Default 2,500.
   */
  readonly maxNodes?: number | undefined;
  /**
   * Keeps the device's screen on while a session is open, and restores the
   * user's screen-off timeout when it closes. On by default: a device that
   * sleeps mid-test fails the next read with a locked screen.
   */
  readonly keepAwake?: boolean | undefined;
  /**
   * Wakes the device and swipes its lock screen away when `app.open()` finds
   * it locked. A device with no lock credential opens; one with a PIN,
   * password, or biometric lock still fails with `APP_UNREACHABLE`, as
   * only its owner can unlock it. On by default: a device that sat idle
   * locks itself before the next run.
   */
  readonly unlock?: boolean | undefined;
  /**
   * How a video is recorded. `'system'` (the default) starts the screen
   * recorder HarmonyOS ships, from its control center toggle: the whole
   * display at full frame rate, with the recorder's capsule and the
   * control center in the first and last moments, and a copy left in the
   * gallery unless `keepRecordings` is set. `'frames'` takes a series of
   * display captures, about one to three a second, that `ffmpeg` on the
   * machine encodes. `false` records none.
   */
  readonly video?: 'system' | 'frames' | false | undefined;
  /** Whether the recordings the system recorder made stay in the device's gallery; by default the engine deletes its copy after fetching it. */
  readonly keepRecordings?: boolean | undefined;
  /**
   * The `ffmpeg` that encodes a `'frames'` recording: a name on `PATH` or a
   * path. Defaults to `E2E_FFMPEG_PATH`, else `ffmpeg` on `PATH`.
   */
  readonly ffmpeg?: string | undefined;
  /**
   * The remote folder the engine writes its layout dumps and screenshots
   * to, which the shell user must be able to write. Default
   * `/data/local/tmp`.
   */
  readonly remoteDir?: string | undefined;
}

const OPTION_KEYS = Object.keys({ hdc: true, device: true, settle: true, maxNodes: true, keepAwake: true, unlock: true, video: true, keepRecordings: true, ffmpeg: true, remoteDir: true } satisfies Record<keyof HarmonyOptions, true>);

/** The options with defaults applied, checked once at config load. */
export interface ResolvedHarmonyOptions {
  readonly hdc: string;
  readonly device: string | undefined;
  readonly settleMs: number;
  readonly maxNodes: number;
  readonly keepAwake: boolean;
  readonly unlock: boolean;
  readonly video: 'system' | 'frames' | false;
  readonly keepRecordings: boolean;
  readonly ffmpeg: string;
  readonly remoteDir: string;
}

const DEFAULT_SETTLE_MS = 150;
const DEFAULT_MAX_NODES = 2500;
const MAX_NODES_LIMIT = 10_000;

/** Checks the option bag the way every config option is checked: unknown keys and wrong types fail the config load. */
export function resolveOptions(options: HarmonyOptions | undefined): ResolvedHarmonyOptions {
  // Only a missing bag defaults: a null one (from JSON an agent wrote for e2e mcp) is a config error, not the defaults.
  const bag: HarmonyOptions = options === undefined ? {} : options;
  if (typeof bag !== 'object' || bag === null) throw new ConfigurationError('INVALID_CONFIG', 'harmony() options must be an object');
  rejectUnknownKeys('harmony() options', bag, OPTION_KEYS);
  const { hdc, device, settle, maxNodes, keepAwake, unlock, video, keepRecordings, ffmpeg, remoteDir } = bag;
  if (hdc !== undefined && (typeof hdc !== 'string' || hdc.trim() === '')) {
    throw new ConfigurationError('INVALID_CONFIG', 'harmony({ hdc }) must be the path of the hdc executable');
  }
  if (device !== undefined && (typeof device !== 'string' || device.trim() === '')) {
    throw new ConfigurationError('INVALID_CONFIG', 'harmony({ device }) must be the key hdc list targets names a device');
  }
  if (settle !== undefined && settle !== false && (!Number.isInteger(settle) || settle < 0)) {
    throw new ConfigurationError('INVALID_CONFIG', 'harmony({ settle }) must be a whole number of milliseconds, or false');
  }
  if (maxNodes !== undefined && (!Number.isInteger(maxNodes) || maxNodes < 50 || maxNodes > MAX_NODES_LIMIT)) {
    throw new ConfigurationError('INVALID_CONFIG', `harmony({ maxNodes }) must be a whole number from 50 to ${MAX_NODES_LIMIT}`);
  }
  if (keepAwake !== undefined && typeof keepAwake !== 'boolean') {
    throw new ConfigurationError('INVALID_CONFIG', 'harmony({ keepAwake }) must be a boolean');
  }
  if (unlock !== undefined && typeof unlock !== 'boolean') {
    throw new ConfigurationError('INVALID_CONFIG', 'harmony({ unlock }) must be a boolean');
  }
  if (video !== undefined && video !== false && video !== 'system' && video !== 'frames') {
    throw new ConfigurationError('INVALID_CONFIG', "harmony({ video }) must be 'system', 'frames', or false");
  }
  if (keepRecordings !== undefined && typeof keepRecordings !== 'boolean') {
    throw new ConfigurationError('INVALID_CONFIG', 'harmony({ keepRecordings }) must be a boolean');
  }
  if (ffmpeg !== undefined && (typeof ffmpeg !== 'string' || ffmpeg.trim() === '')) {
    throw new ConfigurationError('INVALID_CONFIG', 'harmony({ ffmpeg }) must be the path of the ffmpeg executable');
  }
  if (remoteDir !== undefined && (typeof remoteDir !== 'string' || !remoteDir.startsWith('/'))) {
    throw new ConfigurationError('INVALID_CONFIG', 'harmony({ remoteDir }) must be an absolute path on the device');
  }
  return {
    hdc: hdc ?? (process.env['HDC_PATH']?.trim() || 'hdc'),
    device: device,
    settleMs: settle === false ? 0 : (settle ?? DEFAULT_SETTLE_MS),
    maxNodes: maxNodes ?? DEFAULT_MAX_NODES,
    keepAwake: keepAwake !== false,
    unlock: unlock !== false,
    video: video ?? 'system',
    keepRecordings: keepRecordings === true,
    ffmpeg: ffmpeg ?? (process.env['E2E_FFMPEG_PATH']?.trim() || 'ffmpeg'),
    remoteDir: remoteDir ?? '/data/local/tmp',
  };
}
