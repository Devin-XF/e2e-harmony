/**
 * The `hdc` command-line client: how the engine reaches one HarmonyOS
 * device or emulator. Every command runs `hdc` as a child process, addressed
 * with `-t <target>` when a device is named, and every shell command is
 * quoted once, for the device's own `sh`.
 */

import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** What one `hdc` run answered. */
export interface HdcResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** How a command may end: by its own exit, by its timeout, or by cancellation. */
export interface HdcRunOptions {
  readonly signal?: AbortSignal | undefined;
  readonly timeoutMs?: number | undefined;
  /** Set while no device is addressed yet, so a failing run is reported as hdc's own rather than a device's. */
  readonly noDevice?: boolean | undefined;
}

/** `hdc` could not run, stopped by its timeout, or failed on its own account. */
export class HdcFailure extends Error {
  constructor(
    message: string,
    readonly code: number | undefined,
    readonly command: string,
    options?: { readonly cause?: unknown },
  ) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'HdcFailure';
  }
}

/** Default budget of one command, in milliseconds. */
const DEFAULT_TIMEOUT_MS = 60_000;

/** The lines `hdc` prints that say a device is gone, unreachable, or not found. */
const DEVICE_LOST = /\[(Fail|Empty)\]|device not found|not match|connect server failed|no target|Check the daemon status|Connect server failed/iu;

/**
 * Quotes one argument for the device shell: `hdc` hands the text it is
 * given to the device's `sh`, which would otherwise read a space, a quote,
 * a `$`, or a `;` in typed text as its own.
 */
export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'"'"'`)}'`;
}

/** The command the device shell runs: every argument quoted, joined with spaces. */
export function shellCommand(args: readonly string[]): string {
  return args.map(shellQuote).join(' ');
}

export interface HdcClientOptions {
  /** The `hdc` executable: a name on `PATH` or a path. */
  readonly bin?: string | undefined;
  /** The device `hdc list targets` names; omitted for the only device. */
  readonly target?: string | undefined;
}

/** What the engine needs of a connection to hdc's server: what `HdcClient` does, so a test can script it. */
export interface HdcConnection {
  readonly bin: string;
  readonly target: string | undefined;
  forTarget(target: string | undefined): HdcConnection;
  run(args: readonly string[], options?: HdcRunOptions): Promise<HdcResult>;
  shell(args: readonly string[], options?: HdcRunOptions): Promise<string>;
  shellLine(line: string, options?: HdcRunOptions): Promise<string>;
  readFile(remote: string, options?: HdcRunOptions): Promise<Uint8Array>;
  version(options?: HdcRunOptions): Promise<string>;
  listTargets(options?: HdcRunOptions): Promise<HdcTarget[]>;
}

/**
 * One connection to `hdc`'s server. It holds no state: each call starts a
 * process, so calls may run at once, as far as the device allows.
 */
export class HdcClient implements HdcConnection {
  readonly bin: string;
  readonly target: string | undefined;

  constructor(options: HdcClientOptions = {}) {
    this.bin = options.bin ?? 'hdc';
    this.target = options.target;
  }

  /** The same client addressed to one device. */
  forTarget(target: string | undefined): HdcClient {
    return target === this.target ? this : new HdcClient({ bin: this.bin, target });
  }

  /** The first arguments of every run: the device, when one is named. */
  private prefix(): string[] {
    return this.target === undefined ? [] : ['-t', this.target];
  }

  /** Runs `hdc` with `args` after the device prefix. */
  run(args: readonly string[], options: HdcRunOptions = {}): Promise<HdcResult> {
    const command = [this.bin, ...this.prefix(), ...args];
    return new Promise<HdcResult>((resolve, reject) => {
      const child = spawn(command[0] as string, command.slice(1), {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        ...(options.signal === undefined ? {} : { signal: options.signal }),
        timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      });
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
      child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
      child.once('error', (cause) => {
        // A spawn killed by its signal reports that as an error: the abort is the caller's and is handed back as it is.
        if (options.signal?.aborted === true) {
          reject(abortReason(options.signal));
          return;
        }
        const code = (cause as NodeJS.ErrnoException).code;
        reject(
          new HdcFailure(
            code === 'ENOENT'
              ? `hdc was not found at ${JSON.stringify(this.bin)}: install HarmonyOS Device Connector (it ships with DevEco Studio) or set the HDC_PATH environment variable`
              : `hdc could not start: ${(cause as Error).message}`,
            undefined,
            command.join(' '),
            { cause },
          ),
        );
      });
      child.once('close', (code, signal) => {
        const stdout = Buffer.concat(out).toString('utf8');
        const stderr = Buffer.concat(err).toString('utf8');
        if (options.signal?.aborted === true) {
          reject(abortReason(options.signal));
          return;
        }
        if (signal !== null && signal !== undefined) {
          reject(new HdcFailure(`hdc ${args[0] ?? ''} did not finish within its timeout`, undefined, command.join(' ')));
          return;
        }
        if (code === 0) {
          resolve({ code, stdout, stderr });
          return;
        }
        const detail = (stderr.trim() || stdout.trim()).split('\n')[0] ?? '';
        const lost = !options.noDevice && DEVICE_LOST.test(`${stdout}\n${stderr}`);
        reject(
          new HdcFailure(
            lost
              ? `device ${this.target === undefined ? '' : `${this.target} `}did not answer hdc ${args[0] ?? ''}: ${detail}`
              : `hdc ${args.join(' ')} failed (${String(code)}): ${detail}`,
            code ?? undefined,
            command.join(' '),
          ),
        );
      });
    });
  }

  /**
   * Runs one command on the device. `args` are quoted for the device
   * shell, so typed text keeps its spaces and symbols.
   */
  async shell(args: readonly string[], options: HdcRunOptions = {}): Promise<string> {
    const result = await this.run(['shell', shellCommand(args)], options);
    return cleanOutput(result.stdout);
  }

  /** Runs a command line already written for the device shell. */
  async shellLine(line: string, options: HdcRunOptions = {}): Promise<string> {
    const result = await this.run(['shell', line], options);
    return cleanOutput(result.stdout);
  }

  /**
   * Copies a file off the device into a private directory of the host's
   * temp folder and returns its bytes; the copy is deleted again. `hdc
   * file recv` is binary-safe, where the text a `shell` prints is not.
   */
  async readFile(remote: string, options: HdcRunOptions = {}): Promise<Uint8Array> {
    const dir = await mkdtemp(path.join(tmpdir(), 'e2e-harmony-'));
    const local = path.join(dir, 'file.bin');
    try {
      await this.run(['file', 'recv', remote, local], { ...options, timeoutMs: options.timeoutMs ?? 120_000 });
      return new Uint8Array(await readFile(local));
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** `hdc version`: the connector's version line, for diagnostics. */
  async version(options: HdcRunOptions = {}): Promise<string> {
    const result = await this.run(['-v'], { ...options, noDevice: true });
    return (result.stdout.trim() || result.stderr.trim()).split('\n').at(-1)?.trim() ?? 'unknown';
  }

  /**
   * The devices `hdc list targets -v` names, in its order. A line reads
   * `<key>\t<USB|TCP>\t<Connected|Offline>\t<host>\thdc`; one that is not
   * connected is left out.
   */
  async listTargets(options: HdcRunOptions = {}): Promise<HdcTarget[]> {
    const result = await this.run(['list', 'targets', '-v'], { ...options, noDevice: true });
    const targets: HdcTarget[] = [];
    for (const line of result.stdout.split(/\r?\n/u)) {
      const [key, transport, state, address] = line.trim().split(/\s+/u);
      if (key === undefined || key === '[Empty]' || state === undefined) continue;
      if (state.toLowerCase() !== 'connected') continue;
      targets.push({ key, transport: transport as HdcTarget['transport'], address: address ?? '' });
    }
    return targets;
  }
}

/** One device or emulator `hdc` reaches. */
export interface HdcTarget {
  /** What `-t` takes and `hdc list targets` prints: the UDID on a real device. */
  readonly key: string;
  /** How it is connected. */
  readonly transport: 'USB' | 'TCP';
  /** The host of a network device; `localhost` on USB. */
  readonly address: string;
}

/** The error a cancelled `hdc` run fails with: the signal's own reason, which the caller's budget reads. */
function abortReason(signal: AbortSignal): unknown {
  return signal.reason instanceof Error ? signal.reason : new HdcFailure('hdc was cancelled', undefined, 'hdc', { cause: signal.reason });
}

/** hdc prints a trailing blank line after a command and, on Windows, may answer in a different code page for its own errors; the device's own text is UTF-8. */
function cleanOutput(text: string): string {
  return text.replace(/\r\n/gu, '\n').replace(/\n+$/u, '');
}
