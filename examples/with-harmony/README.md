# e2e with HarmonyOS

A HarmonyOS Notes app in ArkUI, tested on a HarmonyOS device or emulator
through [`@e2e-dev/harmony`](https://github.com/e2e-inc/e2e/tree/main/packages/harmony).

The app lists notes with a search field, a "Show done" switch, an "Add
note" row, and a checkbox on every note. Tapping a note opens its detail
page. The tests find its controls by test id, by role, and by text, fill
its fields, flip its switch, go back with the device key, scroll, and take
a screenshot.

## Requirements

- A HarmonyOS device with USB debugging on, or a running emulator.
- [DevEco Studio](https://developer.huawei.com/consumer/cn/deveco-studio/),
  whose SDK ships `hdc`, the device connector the engine drives it with.
- Node 22.22.3+, 24.8+, or 26+.

## Run

Install the packages:

```bash
npm install
```

Build and sign the app for your device. In DevEco Studio, open
`NotesApp`, connect the device, and tick *Automatically generate signature*
under File > Project Structure > Signing Configs; then run:

```bash
npm run build:app
npm run test:e2e
```

The target installs the signed package `appPath` names, then opens the
app on the device `hdc list targets` names. With several connected, name
one with `app: { deviceId: '<udid>' }`. Results are in `.e2e/report.json`.

To test a copy already on the device, delete `appPath` and install the app
from DevEco Studio.

## Layout

- `NotesApp/`: the app. Every control a test addresses carries an `.id()`.
- `e2e.config.ts`: one HarmonyOS target.
- `tests/deterministic.e2e.ts`: the tests, with no model and no key.
