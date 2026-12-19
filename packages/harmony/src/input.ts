/**
 * Touch, keys, and typed text as a person gives them to a HarmonyOS
 * device: every input goes through `uitest uiInput`, which injects the
 * events below the app, in physical pixels of the display.
 */

import { EngineError } from '@e2e-dev/core/engine';
import { shellQuote, type HdcConnection, type HdcRunOptions } from './hdc.ts';

/** A point on the display, in physical pixels. */
export interface Pixel {
  readonly x: number;
  readonly y: number;
}

/** `uitest uiInput` refused an input, or the device could not inject it. */
class InputFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InputFailure';
  }
}

/** The slowest and fastest drag `uiInput swipe` takes, in pixels per second. */
const MIN_VELOCITY = 200;
const MAX_VELOCITY = 40_000;

/** The speed of a drag of `distance` pixels over `durationMs`, within what the tool takes. */
export function dragVelocity(distance: number, durationMs: number): number {
  const px = Math.max(1, Math.abs(distance));
  const ms = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 600;
  return Math.min(MAX_VELOCITY, Math.max(MIN_VELOCITY, Math.round(px / (ms / 1000))));
}

/** How long the device holds a long click: what `uitest uiInput longClick` does by itself. */
export const LONG_PRESS_MS = 1500;

/** Input on one device. */
export class DeviceInput {
  constructor(private readonly hdc: HdcConnection) {}

  /** A tap at a point. */
  tap(point: Pixel, options: HdcRunOptions = {}): Promise<void> {
    return this.ui(['click', String(point.x), String(point.y)], options);
  }

  /** Two taps in a row at a point. */
  doubleTap(point: Pixel, options: HdcRunOptions = {}): Promise<void> {
    return this.ui(['doubleClick', String(point.x), String(point.y)], options);
  }

  /** A press held on a point for about `LONG_PRESS_MS`. */
  longPress(point: Pixel, options: HdcRunOptions = {}): Promise<void> {
    return this.ui(['longClick', String(point.x), String(point.y)], options);
  }

  /** A drag from one point to another over `durationMs`, as a scroll gesture: the finger lifts moving. */
  async swipe(from: Pixel, to: Pixel, durationMs: number, options: HdcRunOptions = {}): Promise<void> {
    const velocity = dragVelocity(Math.hypot(to.x - from.x, to.y - from.y), durationMs);
    await this.ui(['swipe', String(from.x), String(from.y), String(to.x), String(to.y), String(velocity)], options);
    // The drag takes its own time; a gesture asked to last longer than the tool's pace is waited out, so the next read sees it settled.
    const spent = (Math.hypot(to.x - from.x, to.y - from.y) / velocity) * 1000;
    if (durationMs > spent) await sleep(durationMs - spent, options.signal);
  }

  /** A drag that holds first, as a person drags an item: `drag`, which the tool presses before it moves. */
  async drag(from: Pixel, to: Pixel, durationMs: number, options: HdcRunOptions = {}): Promise<void> {
    const velocity = dragVelocity(Math.hypot(to.x - from.x, to.y - from.y), durationMs);
    await this.ui(['drag', String(from.x), String(from.y), String(to.x), String(to.y), String(velocity)], options);
  }

  /** A chord: each code held with the next, as `keyEvent` takes up to three. */
  key(codes: readonly number[], options: HdcRunOptions = {}): Promise<void> {
    if (codes.length === 0) return Promise.resolve();
    return this.ui(['keyEvent', ...codes.map(String)], options);
  }

  /** Types `text` at a point: the tap puts the caret there, the text follows. */
  inputText(point: Pixel, text: string, options: HdcRunOptions = {}): Promise<void> {
    return this.ui(['inputText', String(point.x), String(point.y), text], options);
  }

  /** Types `text` into whatever field holds focus. */
  typeText(text: string, options: HdcRunOptions = {}): Promise<void> {
    return this.ui(['text', text], options);
  }

  /** Runs one `uiInput` command and fails unless the tool reports success. */
  private async ui(args: readonly string[], options: HdcRunOptions): Promise<void> {
    let output: string;
    try {
      output = await this.hdc.shell(['uitest', 'uiInput', ...args], options);
    } catch (cause) {
      throw new EngineError('ENGINE_FAILURE', `uitest uiInput ${args[0] ?? ''} could not run: ${(cause as Error).message}`, { retryable: false, cause });
    }
    if (/no error/iu.test(output)) return;
    // The tool's refusals name the argument; the command's text is left out, since typed text may be a secret.
    const line = output.split('\n').find((part) => part.trim() !== '') ?? '';
    throw new InputFailure(`uitest uiInput ${args[0] ?? ''} did not take the input: ${line.replaceAll(shellQuote(args.at(-1) ?? ''), '<text>')}`);
  }
}

/** Waits `ms`, ending as soon as `signal` aborts. */
export function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', aborted);
      resolve();
    }, ms);
    const aborted = (): void => {
      clearTimeout(timer);
      reject(signal?.reason instanceof Error ? signal.reason : new EngineError('CANCELLED', 'the wait was cancelled', { retryable: false }));
    };
    signal?.addEventListener('abort', aborted, { once: true });
  });
}
