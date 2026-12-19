/**
 * Video recording on a HarmonyOS device. The device has no command that
 * records the screen, so a recording is a series of display captures
 * (`snapshot_display`, about three a second) that ffmpeg encodes into one
 * video file when the recording stops.
 */

import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { EngineError, type VideoFile } from '@e2e-dev/core/engine';
import type { HdcRunOptions } from './hdc.ts';

/** What one ffmpeg encodes the frames into. */
export interface Encoder {
  readonly bin: string;
  readonly codec: 'libx264' | 'libvpx-vp9';
}

/** Probes `ffmpeg` once: the configured path, else one on `PATH`. `undefined` when none can encode. */
export function findFfmpeg(configured: string | undefined, env: Readonly<Record<string, string | undefined>> = process.env): Encoder | undefined {
  const bin = configured ?? (env['E2E_FFMPEG_PATH']?.trim() || 'ffmpeg');
  const probe = spawnSync(bin, ['-hide_banner', '-encoders'], { encoding: 'utf8', timeout: 15_000, windowsHide: true });
  if (probe.status !== 0) return undefined;
  if (probe.stdout.includes('libx264')) return { bin, codec: 'libx264' };
  if (probe.stdout.includes('libvpx-vp9')) return { bin, codec: 'libvpx-vp9' };
  return undefined;
}

/** The arguments that encode numbered JPEG frames into one video. */
function encodeArguments(encoder: Encoder, frames: string, output: string, fps: number): readonly string[] {
  const scale = 'scale=trunc(iw/2)*2:trunc(ih/2)*2';
  return encoder.codec === 'libx264'
    ? ['-hide_banner', '-loglevel', 'error', '-framerate', String(fps), '-i', frames, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-vf', scale, '-y', output]
    : ['-hide_banner', '-loglevel', 'error', '-framerate', String(fps), '-i', frames, '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p', '-vf', scale, '-y', output];
}

/** One recording of the display, from `start` to `stop`. */
export class ScreenRecording {
  private frames = 0;
  private startedAt: string | undefined;
  private loop: Promise<void> | undefined;
  private stopped = false;
  private directory: string | undefined;

  constructor(
    private readonly capture: (local: string) => Promise<void>,
    private readonly encoder: Encoder,
    private readonly remote: string,
  ) {}

  /** Starts capturing frames; each is one display capture written to a private folder. */
  start(): void {
    this.startedAt = new Date().toISOString();
    this.loop = this.run();
  }

  private async run(): Promise<void> {
    const directory = (this.directory = await mkdtemp(path.join(tmpdir(), 'e2e-harmony-video-')));
    try {
      while (!this.stopped) {
        const local = path.join(directory, `frame${String(this.frames).padStart(5, '0')}.jpg`);
        await this.capture(local);
        await stat(local);
        this.frames += 1;
      }
    } catch {
      // A capture that failed, or one cancelled with the session, ends the recording with the frames it has.
      this.stopped = true;
    }
  }

  /**
   * Stops capturing and encodes what was captured. A recording with no
   * frame, as one of a surface that showed nothing, is no segment.
   */
  async stop(options: HdcRunOptions = {}): Promise<readonly VideoFile[]> {
    this.stopped = true;
    await this.loop;
    const directory = this.directory;
    if (directory === undefined || this.frames === 0) {
      if (directory !== undefined) await rm(directory, { recursive: true, force: true }).catch(() => undefined);
      return [];
    }
    const extension = this.encoder.codec === 'libx264' ? 'mp4' : 'webm';
    const output = path.join(directory, `video.${extension}`);
    const fps = Math.max(1, Math.round((this.frames * 1000) / Math.max(1, Date.now() - Date.parse(this.startedAt ?? new Date().toISOString()))));
    try {
      const encoded = await new Promise<{ readonly code: number | null; readonly stderr: string }>((resolve) => {
        const out: Buffer[] = [];
        const child = spawn(this.encoder.bin, encodeArguments(this.encoder, path.join(directory, 'frame%05d.jpg'), output, fps), {
          windowsHide: true,
          stdio: ['ignore', 'ignore', 'pipe'],
          ...(options.signal === undefined ? {} : { signal: options.signal }),
        });
        child.stderr.on('data', (chunk: Buffer) => out.push(chunk));
        child.once('error', () => resolve({ code: -1, stderr: 'ffmpeg could not start' }));
        child.once('close', (code) => resolve({ code, stderr: Buffer.concat(out).toString('utf8') }));
      });
      if (encoded.code !== 0) throw new EngineError('ENGINE_FAILURE', `ffmpeg could not encode the recording: ${encoded.stderr.split('\n').at(-2) ?? encoded.stderr}`.trim(), { retryable: false });
      return [{ data: new Blob([new Uint8Array(await readFile(output))], { type: `video/${extension}` }), startedAt: this.startedAt ?? new Date().toISOString() }];
    } finally {
      await rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

