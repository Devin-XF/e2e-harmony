# Layout dumps

Each `.json` here is what `uitest dumpLayout` wrote for one screen of a
HarmonyOS 6.1 device (HUAWEI Mate X5, cover display, 1080x2504 at 3.125):

- `mail-home.json`, `mail-compose.json`, `mail-compose-keyboard.json`:
  the mail demo app (`com.example.uitest_project`), its home list, its
  compose page, and the compose page with the soft keyboard showing.
- `settings-home.json`: the device's Settings app.
- `lock-screen.json`: the lock screen.
- `notes-web.json`: the Notes example app on its web shop page, with what the
  `Web` component shows listed under it.
- `system-dialog.json`: a system dialog (the USB connection prompt) over the
  screen, written down from a dump of it.
- `bundle.json`: the record `bm dump -n` answers for the mail app.

To refresh one, run `hdc shell uitest dumpLayout -p /data/local/tmp/x.json`
and `hdc shell cat /data/local/tmp/x.json` on the screen in question.
