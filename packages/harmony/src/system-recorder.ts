/**
 * Video recording with the screen recorder HarmonyOS ships. Its extension
 * ability starts a recording under a file name the caller chooses, and the
 * same call stops it; the recording is then copied out of the media library
 * by that name. It records the whole display at full frame rate, with the
 * recorder's capsule in the picture, and needs nothing on the machine.
 */

import { EngineError, type VideoFile } from '@e2e-dev/core/engine';
import type { HdcConnection } from './hdc.ts';
import { parseLayout, type RawNode } from './layout.ts';

/** The bundle of the system's screen recorder. */
const RECORDER_BUNDLE = 'com.huawei.hmos.screenrecorder';

/** The extension ability of the recorder that starts a recording, and stops the one running. */
const RECORDER_ABILITY = 'com.huawei.hmos.screenrecorder.ServiceExtAbility';

/** The want parameter that names the file the recording is saved under. */
const FILE_PARAMETER = 'CustomizedFileName';

/** How long the media library may take to file a recording after the recorder stops. */
const FILED_TIMEOUT_MS = 30_000;

/** The arguments of the call that starts a recording saved as `name`, and stops it when one is running. */
export function recorderCall(name: string): readonly string[] {
  return ['aa', 'start', '-b', RECORDER_BUNDLE, '-a', RECORDER_ABILITY, '--ps', FILE_PARAMETER, name];
}

/** The media library's address in the answer of `mediatool query <name> -u`, or `undefined` when it names none. */
export function libraryAddress(query: string): string | undefined {
  return /^"?(file:[^"\n]+)"?$/mu.exec(query)?.[1];
}

/** The screen recorder of the device, driven through its own extension ability. */
export class SystemRecorder {
  private name: string | undefined;
  private startedAt: string | undefined;

  constructor(
    private readonly hdc: HdcConnection,
    /** The folder on the device the recording is copied to before it is read. */
    private readonly remoteDir: string,
  ) {}

  /** Starts a recording, saved under a name of the engine's own. */
  async start(): Promise<void> {
    if (this.name !== undefined) throw new EngineError('INVALID_STATE', 'this session is already recording', { retryable: false });
    if (await this.showingCapsule()) throw new EngineError('INVALID_STATE', 'the screen recorder of the device is already recording: stop it on the device first', { retryable: false });
    this.name = `e2e_${Date.now()}.mp4`;
    this.startedAt = new Date().toISOString();
    const answer = await this.hdc.shell(recorderCall(this.name));
    if (/start ability successfully/iu.test(answer)) return;
    this.name = undefined;
    this.startedAt = undefined;
    throw new EngineError('UNSUPPORTED_CAPABILITY', `the screen recorder of the device did not start: ${answer.split('\n')[0] ?? ''}`.trim(), { retryable: false });
  }

  /**
   * Stops the recording and returns the video it saved, copied out of the
   * media library; the library's copy is deleted unless `keep` is set. A
   * recording the library never filed is no segment.
   */
  async stop(keep = false): Promise<readonly VideoFile[]> {
    const name = this.name;
    const startedAt = this.startedAt;
    this.name = undefined;
    this.startedAt = undefined;
    if (name === undefined) return [];
    await this.hdc.shell(recorderCall(name));
    const address = await this.filed(name);
    if (address === undefined) return [];
    await this.hdc.shellLine(`mediatool recv ${address} ${this.remoteDir}`);
    const copied = `${this.remoteDir}/${name}`;
    await this.settled(copied);
    const bytes = await this.hdc.readFile(copied);
    await this.hdc.shell(['rm', '-f', copied]);
    if (!keep) await this.hdc.shellLine(`mediatool delete ${address}`).catch(() => undefined);
    if (bytes.length === 0) return [];
    return [{ data: new Blob([bytes.slice().buffer as ArrayBuffer], { type: 'video/mp4' }), startedAt: startedAt ?? new Date().toISOString() }];
  }

  /** Whether the recorder's capsule is on screen, as it is while the device records. */
  private async showingCapsule(): Promise<boolean> {
    const remote = `${this.remoteDir}/e2e-recorder-probe.json`;
    await this.hdc.shell(['uitest', 'dumpLayout', '-p', remote]);
    const layout = parseLayout(await this.hdc.shell(['cat', remote]));
    await this.hdc.shell(['rm', '-f', remote]).catch(() => undefined);
    return layout !== undefined && layout.windows.some((window) => holdsRecorder(window));
  }

  /** The media library's address of the recording saved as `name`, once it has filed it. */
  private async filed(name: string): Promise<string | undefined> {
    // The library files a recording the moment the recorder stops, so the first question comes at once.
    for (let waited = 0; waited < FILED_TIMEOUT_MS; waited += 500) {
      if (waited > 0) await sleep(500);
      const address = libraryAddress(await this.hdc.shellLine(`mediatool query ${name} -u`));
      if (address !== undefined) return address;
    }
    return undefined;
  }

  /** Waits until the copy on the device has stopped growing: the library hands it over in the background. */
  private async settled(remote: string): Promise<void> {
    let previous = -1;
    for (let waited = 0; waited < 20_000; waited += 200) {
      await sleep(waited === 0 ? 0 : 200);
      const size = Number(/\s(\d+)\s+\d{4}-\d\d-\d\d/u.exec(await this.hdc.shell(['ls', '-la', remote]))?.[1] ?? -1);
      if (size > 0 && size === previous) return;
      previous = size;
    }
  }
}

/** Whether a node of a layout dump, or one below it, belongs to the recorder's capsule. */
function holdsRecorder(node: RawNode): boolean {
  return /screenrecorder/u.test(node.attributes['id'] ?? '') || node.children.some(holdsRecorder);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
