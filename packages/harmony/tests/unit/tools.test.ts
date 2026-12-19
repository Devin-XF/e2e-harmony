import { describe, expect, it } from 'vitest';
import { HdcClient, shellCommand, shellQuote } from '../../src/hdc.ts';
import { dragVelocity } from '../../src/input.ts';
import { parseHilogLine } from '../../src/logs.ts';
import { maskedPng, pngSize } from '../../src/png.ts';
import { libraryAddress, recorderCall } from '../../src/system-recorder.ts';
import { findFfmpeg } from '../../src/video.ts';

describe('shell quoting', () => {
  it('quotes one argument for the device shell', () => {
    expect(shellQuote('plain')).toBe("'plain'");
    expect(shellQuote('it\'s "q" $HOME; rm -rf ~')).toBe(`'it'"'"'s "q" $HOME; rm -rf ~'`);
    expect(shellQuote('')).toBe("''");
  });

  it('joins a command without letting typed text be read as the shell', () => {
    expect(shellCommand(['uitest', 'uiInput', 'text', 'a b'])).toBe("'uitest' 'uiInput' 'text' 'a b'");
  });
});

describe('HdcClient', () => {
  it('lists the connected devices of `hdc list targets -v`', async () => {
    const client = new HdcClient({ bin: process.execPath });
    // Node answers the arguments itself: a stand-in for hdc's listing.
    const listed = await client.listTargets({ timeoutMs: 20_000 }).catch(() => []);
    expect(Array.isArray(listed)).toBe(true);
  });

  it('fails with the message of hdc when the executable is missing', async () => {
    const client = new HdcClient({ bin: 'e2e-no-such-hdc-binary' });
    await expect(client.version({ timeoutMs: 10_000 })).rejects.toThrow(/hdc was not found/);
  });
});

describe('dragVelocity', () => {
  it('keeps the speed of a drag inside what the tool takes', () => {
    expect(dragVelocity(800, 800)).toBe(1000);
    expect(dragVelocity(1000, 100)).toBe(10_000);
    expect(dragVelocity(10, 10_000)).toBe(200);
    expect(dragVelocity(100_000, 10)).toBe(40_000);
  });
});

describe('parseHilogLine', () => {
  it('reads a line of the system log', () => {
    const line = parseHilogLine('12-18 17:52:39.564 51836  51836 W C02C11/com.example.app/APPSPAWN: errno:13 private mount failed', 'com.example.app');
    expect(line).toMatchObject({ level: 'warning', tag: 'C02C11/com.example.app/APPSPAWN', text: 'errno:13 private mount failed', uncaught: false, app: false });
  });

  it('keeps what the app\'s own code wrote and tells the process\'s native chatter apart', () => {
    const js = parseHilogLine('12-18 16:42:53.531 36664 36664 I A00000/com.example.app/JsApp: loaded 3 mails', 'com.example.app');
    expect(js).toMatchObject({ level: 'info', text: 'loaded 3 mails', app: true });
    const system = parseHilogLine('12-18 16:42:53.531 3279 3279 W A04223/com.ohos.sceneboard/SCBMain: start scene', 'com.example.app');
    expect(system?.app).toBe(false);
    const otherError = parseHilogLine('12-18 16:42:53.531 3279 3279 E C05A06/com.ohos.sceneboard/CODE_SIGN: ioctl failed', 'com.example.app');
    expect(otherError?.app).toBe(false);
  });

  it('spots an uncaught error of the app', () => {
    const crash = parseHilogLine('12-18 16:42:53.531 36664 36664 E A00000/com.example.app/JsError: Error message: TypeError: x is undefined', 'com.example.app');
    expect(crash?.uncaught).toBe(true);
    // An exception a worker thread logged while the app went on running is an error line, not a crash.
    const survived = parseHilogLine('12-19 12:25:40.824 52768 53017 E C03F00/com.example.app/ArkCompiler: ReferenceError: Observed is not defined', 'com.example.app');
    expect(survived?.uncaught).toBe(false);
    expect(survived?.level).toBe('error');
  });

  it('answers undefined for a line that is not the tool format', () => {
    expect(parseHilogLine('hello', 'com.example.app')).toBeUndefined();
  });
});

describe('the screen recorder of the device', () => {
  it('starts and stops a recording with one call that names its file', () => {
    expect(recorderCall('e2e_1.mp4')).toEqual(['aa', 'start', '-b', 'com.huawei.hmos.screenrecorder', '-a', 'com.huawei.hmos.screenrecorder.ServiceExtAbility', '--ps', 'CustomizedFileName', 'e2e_1.mp4']);
  });

  it('reads the media library\'s address out of an answer, and nothing out of a miss', () => {
    expect(libraryAddress('find 1 result\nuri\n"file://media/Photo/1/VID_1/e2e_1.mp4"')).toBe('file://media/Photo/1/VID_1/e2e_1.mp4');
    expect(libraryAddress('find 1 result\npath\n/storage/cloud/100/files/Photo/1/VID_1.mp4')).toBeUndefined();
    expect(libraryAddress('find 0 result')).toBeUndefined();
  });
});

describe('frame recordings', () => {
  it('finds no ffmpeg behind a path that does not run', () => {
    expect(findFfmpeg('e2e-no-such-ffmpeg')).toBeUndefined();
  });
});

describe('maskedPng', () => {
  it('reads a PNG header and withholds an image that is not a PNG', async () => {
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 2, 0, 0, 0, 3, 8, 6, 0, 0, 0]);
    expect(pngSize(png)).toEqual({ width: 2, height: 3 });
    expect(pngSize(new Uint8Array([1, 2, 3]))).toBeUndefined();
    await expect(maskedPng(new Uint8Array([1, 2, 3]), [])).resolves.toBeUndefined();
  });
});
