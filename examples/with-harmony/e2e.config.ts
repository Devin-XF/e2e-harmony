import type { E2EConfig } from 'e2e';
import { harmony } from '@e2e-dev/harmony';

/**
 * The Notes app on a HarmonyOS device or emulator, through hdc. The device
 * is the one `hdc list targets` names; with several connected, say which:
 * `app: { deviceId: '<udid>' }` or `harmony({ device: '<udid>' })`.
 *
 * `appPath` installs the package a build signed for the device wrote, so a
 * fresh checkout needs no manual install. Delete it to drive the copy the
 * device already has.
 */
const bundleId = 'com.example.e2enotes';

export default {
  tests: 'tests/**/*.e2e.ts',
  targets: [
    {
      name: 'harmonyos',
      engine: harmony(),
      app: {
        bundleId,
        appPath: process.env.E2E_HARMONY_APP_PATH ?? 'NotesApp/entry/build/default/outputs/default/entry-default-signed.hap',
      },
    },
  ],
  // One device drives one worker: a second would act on the same screen.
  workers: 1,
} satisfies E2EConfig;
