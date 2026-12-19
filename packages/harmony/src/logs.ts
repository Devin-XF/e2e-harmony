/**
 * What the app writes to the system log (`hilog`), streamed by process id:
 * every line of the app's process becomes a `console` event, and a line
 * that reports an uncaught error becomes a `pageError` event.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import type { EngineEvent, LogLevel } from '@e2e-dev/core/engine';

/** One parsed line of `hilog`. */
export interface HilogLine {
  readonly level: LogLevel;
  /** The domain and tag the line was written under, such as `A00000/com.example.app/JsApp`. */
  readonly tag: string;
  readonly text: string;
  /** The line reports an error of the app's script that nothing caught, as a crash of the app does; an exception the app logged and survived is not one. */
  readonly uncaught: boolean;
  /** The app's own code wrote the line: the log domain of ArkTS (`A00000`), where `console.log`, `console.error`, and `hilog` of the app's scripts land. */
  readonly app: boolean;
}

const LINE = /^(\d\d-\d\d)\s+(\d\d:\d\d:\d\d\.\d{3})\s+(\d+)\s+(\d+)\s+([DIWEFVA])\s+([0-9A-Fa-f]+)\/(.+?):\s?(.*)$/u;

/** The levels of `hilog` as the engine's log levels; a fatal or abort line is an error. */
const LEVELS: Readonly<Record<string, LogLevel>> = { D: 'debug', I: 'info', W: 'warning', E: 'error', F: 'error', A: 'error', V: 'debug' };

/** Reads one line of `hilog`; `undefined` for one that is not the tool's format. */
export function parseHilogLine(line: string, bundle: string): HilogLine | undefined {
  const match = LINE.exec(line);
  if (match === null) return undefined;
  const letter = match[5] ?? '';
  const domain = match[6] ?? '';
  const tag = match[7] ?? '';
  const message = (match[8] ?? '').trim();
  // A script that crashed the app logs its error message and stack under the compiler's tag. A bare exception a worker
  // thread of the app logged and went on from (Settings does so while it starts) is a console error, not a crash.
  const uncaught = /[EFA]/u.test(letter) && /(Error message:|Uncaught|jscrash|JsError|appfreeze|app crash)/iu.test(message);
  const app = domain === 'A00000' || (uncaught && tag.startsWith(`${bundle}/`));
  return { level: LEVELS[letter] ?? 'info', tag: `${domain}/${tag}`, text: message, uncaught, app };
}

/** Streams the lines of one process and reports each as an engine event. */
export class HilogStream {
  private child: ChildProcess | undefined;
  private buffer = '';
  private stopped = false;

  constructor(
    private readonly hdc: string,
    private readonly target: string | undefined,
    private readonly pid: number,
    /** The app's bundle name: an error or a warning under it is the app's, where one under a system service is not. */
    private readonly bundle: string,
  ) {}

  /** Starts reading; each complete line reaches `onEvent` once it is parsed. */
  start(onEvent: (event: EngineEvent) => void): void {
    const args = [...(this.target === undefined ? [] : ['-t', this.target]), 'shell', 'hilog', '-P', String(this.pid)];
    const child = (this.child = spawn(this.hdc, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }));
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      this.buffer += chunk;
      const lines = this.buffer.split('\n');
      this.buffer = lines.pop() ?? '';
      for (const line of lines) {
        const parsed = parseHilogLine(line.trimEnd(), this.bundle);
        // The process's native startup chatter (appspawn, SELinux, IPC threads) is the system's, not the app's: what the app wrote is kept.
        if (parsed === undefined || this.stopped || !parsed.app) continue;
        const event = toEvent(parsed);
        if (event !== undefined) onEvent(event);
      }
    });
    // The stream's own errors (a device gone) end it quietly: the next read reports the device.
    child.stderr?.on('data', () => undefined);
    child.once('error', () => undefined);
    child.once('exit', () => {
      if (this.child === child) this.child = undefined;
    });
  }

  /** Ends the stream and waits for the process to go. */
  async stop(): Promise<void> {
    this.stopped = true;
    const child = this.child;
    this.child = undefined;
    if (child === undefined || child.exitCode !== null) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        resolve();
      }, 2000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      child.kill();
    });
  }
}

/** The event a line becomes: a `pageError` for an uncaught error, else a `console` line. */
function toEvent(line: HilogLine): EngineEvent | undefined {
  if (line.text === '') return undefined;
  if (line.uncaught) {
    return { type: 'pageError', text: `${line.tag}: ${line.text}`, error: { name: 'Error', message: line.text, stack: '' } };
  }
  return { type: 'console', level: line.level, text: `${line.tag}: ${line.text}` };
}
