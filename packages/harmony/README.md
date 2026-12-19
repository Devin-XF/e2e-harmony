# @e2e-dev/harmony

The HarmonyOS engine for [`e2e`](https://www.npmjs.com/package/e2e): apps
on a HarmonyOS phone, tablet, or 2-in-1, and on an emulator, read and
driven through `hdc` and the ArkUI inspector tree, through the same
`@e2e-dev/core/engine` contract the browser and mobile engines implement.
A test written against `screen`, `expect`, `app`, and `agent` runs on a
HarmonyOS target unchanged.

> [!NOTE]
> **HarmonyOS support is experimental.** The engine API and behavior
> can change in any release, including a
> patch, until it's stable. Pin `@e2e-dev/harmony` to an exact version in
> `package.json`, with no `^`, and read the
> [release notes](https://github.com/e2e-inc/e2e/releases) before you upgrade.

The engine needs `hdc`, the HarmonyOS Device Connector, on `PATH` (it
ships with DevEco Studio; `HDC_PATH` or `harmony({ hdc })` names it
elsewhere) and a device with USB debugging on, or a running emulator. Its
platform label is `harmonyos`.

## Install

```bash
npm install --save-dev e2e @e2e-dev/harmony
```

## Use

```ts title="e2e.config.ts"
import type { E2EConfig } from 'e2e';
import { harmony } from '@e2e-dev/harmony';

export default {
  targets: [
    {
      name: 'harmonyos',
      engine: harmony(),
      app: { bundleId: 'com.example.app' },
    },
  ],
  workers: 1,
} satisfies E2EConfig;
```

```ts title="tests/notes.e2e.ts"
import { expect } from 'e2e';
import { test } from '@e2e-dev/harmony';

test('adds a note', async ({ app, screen }) => {
  await app.open({ restart: true });
  await screen.getByTestId('newNoteInput').fill('Write the e2e report');
  await screen.getByRole('button', { name: 'Add note' }).tap();
  await expect(screen.getByText('Write the e2e report')).toBeVisible();
});
```

See the [HarmonyOS guide](https://e2e.com/docs/harmony) for the app a
target declares, the options of `harmony()`, and what the device can and
cannot do.
