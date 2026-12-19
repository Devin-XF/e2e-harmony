/** A scripted `hdc` for unit tests: every command answered from a table, and each one recorded. */

import { readFileSync } from 'node:fs';
import { shellCommand, type HdcRunOptions, type HdcTarget } from '../../src/hdc.ts';

/** A layout dump captured from a device, by fixture name. */
export function fixture(name: string): string {
  return readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8');
}

/** The hdc commands a test expects, in order, as `hdc` ran them. */
export type Command = { readonly args: readonly string[]; readonly line: string };

/** What the scripted client answers a command with, or `undefined` to let the table decide. */
export type Answer = string | ((args: readonly string[]) => string | Promise<string>);

/** A stand-in for `HdcClient` with the members the surface and the engine call. */
export class FakeHdc {
  readonly bin = 'hdc';
  readonly target: string | undefined;
  readonly commands: Command[] = [];
  /** The connected devices `list targets` names. */
  targets: readonly HdcTarget[] = [{ key: 'DEVICE1', transport: 'USB', address: 'localhost' }];
  /** What the device says of itself. */
  params: Readonly<Record<string, string>> = {
    'const.product.model': 'ALT-AL10',
    'const.product.name': 'HUAWEI Mate X5',
    'const.product.brand': 'HUAWEI',
    'const.ohos.fullname': 'OpenHarmony-6.1.0.115',
    'const.ohos.apiversion': '23',
  };
  /** The process ids `pidof` answers, by bundle; a bundle left out runs no process. */
  pids: Readonly<Record<string, string>> = {};
  /** The installed bundles `bm dump -n` answers, by name; any other is not installed. */
  bundles: Readonly<Record<string, string>> = {};
  /** The power state `hidumper` reports. */
  power = 'AWAKE';
  /** Whether the window manager shows the lock screen's window on screen. */
  locked = false;
  /** What the next `cat` of a dump answers, in order; the last one repeats. */
  dumps: string[] = [];
  /** What a file read answers. */
  file: Uint8Array = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  /** Answers for commands the table does not cover, matched on the command line. */
  answers: readonly { readonly match: RegExp; readonly answer: Answer }[] = [];
  /** Set by a command's answer to make the next run fail. */
  failure: Error | undefined;

  constructor(target?: string) {
    this.target = target;
  }

  forTarget(target: string | undefined): FakeHdc {
    return target === this.target ? this : Object.assign(new FakeHdc(target), this, { target });
  }

  async run(args: readonly string[], _options: HdcRunOptions = {}): Promise<{ code: number; stdout: string; stderr: string }> {
    if (this.failure !== undefined) throw this.failure;
    const line = args.join(' ');
    this.commands.push({ args, line });
    if (line === 'list targets -v') return { code: 0, stdout: `${this.targets.map((target) => `${target.key}\t\t${target.transport}\tConnected\t${target.address}\thdc`).join('\n')}\n`, stderr: '' };
    if (line === '-v') return { code: 0, stdout: 'Ver: 3.2.0d\n', stderr: '' };
    if (args[0] === 'file') return { code: 0, stdout: 'FileTransfer finish\n', stderr: '' };
    if (args[0] !== 'shell') return { code: 0, stdout: '', stderr: '' };
    const command = (args[1] ?? '').replaceAll(/^'|'$/gu, (m) => m);
    return { code: 0, stdout: `${await this.answer(command)}\n`, stderr: '' };
  }

  async shell(args: readonly string[], options: HdcRunOptions = {}): Promise<string> {
    const result = await this.run(['shell', shellCommand(args)], options);
    return result.stdout.replace(/\n+$/u, '');
  }

  async shellLine(line: string, options: HdcRunOptions = {}): Promise<string> {
    const result = await this.run(['shell', line], options);
    return result.stdout.replace(/\n+$/u, '');
  }

  async readFile(_remote: string, _options: HdcRunOptions = {}): Promise<Uint8Array> {
    this.commands.push({ args: ['file', 'recv', _remote], line: `file recv ${_remote ?? ''}` });
    return this.file;
  }

  async version(options: HdcRunOptions = {}): Promise<string> {
    return (await this.run(['-v'], options)).stdout.trim();
  }

  async listTargets(options: HdcRunOptions = {}): Promise<HdcTarget[]> {
    const out = (await this.run(['list', 'targets', '-v'], options)).stdout;
    return out.split('\n').flatMap((line) => {
      const [key, transport, state, address] = line.trim().split(/\s+/u);
      return key === undefined || state?.toLowerCase() !== 'connected' ? [] : [{ key, transport: transport as 'USB' | 'TCP', address: address ?? '' }];
    });
  }

  private async answer(quoted: string): Promise<string> {
    // The table is written without the shell's quoting.
    const command = quoted.replaceAll("'", '');
    for (const { match, answer } of this.answers) {
      if (!match.test(command)) continue;
      return typeof answer === 'string' ? answer : answer(command.split(' '));
    }
    const param = /^param get (\S+)$/u.exec(command);
    if (param !== null) return this.params[param[1] as string] ?? '';
    if (command.startsWith('hidumper -s WindowManagerService')) return `WindowName DisplayId Pid WinId Type Mode Flag ZOrd Orientation\nSCBScreenLock14       0         3279    19    2110 1    0    ${this.locked ? 2000 : -1}   0           [ 0    0    1080 2504 ]`;
    if (command.startsWith('hidumper -s DisplayManagerService')) return 'Screen ID: 0\nDensity:                      3.125\nBounds<L,T,W,H>:              0, 0, 1080, 2504, \nScreen ID: 1028\nDensity: 500';
    if (command.startsWith('hidumper -s PowerManagerService')) return `Current State: ${this.power}  Reason: 1`;
    if (command === 'power-shell wakeup') this.power = 'AWAKE';
    const dump = /^bm dump -n (\S+)$/u.exec(command);
    if (dump !== null) return this.bundles[dump[1] as string] ?? 'error: failed to dump';
    const pid = /^pidof (\S+)$/u.exec(command);
    if (pid !== null) return this.pids[pid[1] as string] ?? '';
    if (command.startsWith('uitest dumpLayout')) return 'DumpLayout saved to:/data/local/tmp/x.json';
    if (command.startsWith('cat ')) return this.dumps[Math.min(this.dumps.length - 1, this.cats++)] ?? '{}';
    if (command.startsWith('uitest uiInput')) return 'No Error';
    if (command.startsWith('uinput -T')) return 'touch down';
    if (command.startsWith('uitest screenCap')) return 'ScreenCap saved to /data/local/tmp/x.png';
    if (command.startsWith('aa start')) return 'start ability successfully';
    if (command.startsWith('bm install')) return 'install bundle successfully';
    if (command.startsWith('aa force-stop') || command.startsWith('bm clean') || command.startsWith('rm ') || command.startsWith('power-shell')) return '';
    throw new Error(`the scripted hdc has no answer for: ${command}`);
  }

  private cats = 0;

  /** The commands so far as lines, as the device shell ran them. */
  lines(): string[] {
    return this.commands.map((command) => command.line.replace(/^shell /u, ''));
  }

  /** The input commands so far: `uitest uiInput` and `uinput -T`. */
  inputs(): string[] {
    return this.lines().filter((line) => line.replaceAll("'", '').includes('uitest uiInput') || line.replaceAll("'", '').includes('uinput -T'));
  }
}
