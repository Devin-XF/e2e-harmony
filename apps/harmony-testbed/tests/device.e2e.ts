import { existsSync } from 'node:fs';
import { expect } from 'e2e';
import { test } from '@e2e-dev/harmony';

// The suite runs against the mail demo app `E2E_HARMONY_APP` names (default
// com.example.uitest_project) on the device `hdc list targets` names. Every
// test opens the app fresh, so each starts on its home list. The demo swaps
// its compose page in place, so the device's Back key leaves the app from
// there: `screen.back()` is covered on the Settings target instead.
const mail = { targets: ['harmonyos-mail'] };
const bundle = process.env.E2E_HARMONY_APP ?? 'com.example.uitest_project';

test('reads the screen by test id, text, role, label, and placeholder', mail, async ({ app, screen }) => {
  await app.open({ restart: true });
  await expect(screen.getByTestId('mailSearchInput')).toBeVisible();
  await expect(screen.getByText('Northstar Mail', { exact: true })).toBeVisible();
  await expect(screen.getByRole('button', { name: '管理' })).toBeVisible();
  await expect(screen.getByRole('button', { name: /收件箱/ })).toBeVisible();
  await expect(screen.getByPlaceholder('搜索邮件、联系人或主题')).toBeVisible();
  await expect(screen.getByLabel('Northstar Mail', { exact: true })).toBeVisible();
  await expect(screen.getByTestId('operationMessage')).toHaveText('工作邮箱已同步');
  await expect(screen.getByTestId('composeButton')).toBeEnabled();
  await expect(screen.getByTestId('folderInbox')).toHaveAttribute('clickable', 'true');
  await expect(screen.getByTestId('composeButton')).toHaveAttribute('type', 'Button');
  expect(await screen.getByRole('textbox').count()).toBe(1);
  const box = await screen.getByTestId('composeButton').boundingBox();
  expect(box).not.toBeNull();
  expect(box?.width).toBeGreaterThan(30);
  await expect(screen.getByTestId('composeButton')).toBeInViewport();
});

test('taps a control and reads what the app made of it', mail, async ({ app, screen }) => {
  await app.open({ restart: true });
  await screen.getByTestId('folderInbox').tap();
  await expect(screen.getByTestId('operationMessage')).toHaveText('已打开 收件箱');
  await screen.getByRole('button', { name: '管理' }).tap();
  await expect(screen.getByText('已打开 收件箱')).toBeHidden();
});

test('fills fields, types, presses keys, and clears', mail, async ({ app, screen }) => {
  await app.open({ restart: true });
  await screen.getByTestId('composeButton').tap();
  const to = screen.getByTestId('composeToInput');
  const subject = screen.getByTestId('composeSubjectInput');
  await to.fill('lena@example.com');
  await expect(to).toHaveValue('lena@example.com');
  await expect.poll(() => screen.keyboard.isShown()).toBe(true);
  await subject.fill('Launch review');
  await expect(subject).toHaveValue('Launch review');
  await screen.keyboard.type(' tomorrow');
  await expect(subject).toHaveValue('Launch review tomorrow');
  await screen.keyboard.press('Backspace');
  await expect(subject).toHaveValue('Launch review tomorro');
  await subject.press('Control+a');
  await screen.keyboard.type('Q3');
  await expect(subject).toHaveValue('Q3');
  await to.clear();
  await expect(to).toHaveValue('');
  await screen.keyboard.dismiss();
  await expect.poll(() => screen.keyboard.isShown()).toBe(false);
  await subject.fill('中文主题 with spaces');
  await expect(subject).toHaveValue('中文主题 with spaces');
  await subject.pressSequentially('!');
  await expect(subject).toHaveValue('中文主题 with spaces!');
});

test('sends a composed message and sees the status line', mail, async ({ app, screen }) => {
  await app.open({ restart: true });
  await screen.getByTestId('composeButton').tap();
  await screen.getByTestId('composeToInput').fill('bobby.bright@northstar-ops.cn');
  await screen.getByTestId('composeSubjectInput').fill('Q3 Launch Review');
  await screen.getByTestId('composeBodyInput').fill('Please confirm the release schedule.');
  await screen.getByTestId('sendComposeButton').tap();
  await expect(screen.getByTestId('operationMessage')).toHaveText('邮件已发送');
  await expect(screen.getByTestId('sendComposeButton')).toBeHidden();
});

test('cancels a draft with a long press on its button', mail, async ({ app, screen }) => {
  await app.open({ restart: true });
  await screen.getByTestId('composeButton').tap();
  await screen.getByTestId('cancelComposeButton').longPress({ duration: 200 });
  await expect(screen.getByTestId('operationMessage')).toHaveText('草稿已保存在本地');
});

test('taps at a point, swipes, and scrolls to an edge', mail, async ({ app, screen }) => {
  await app.open({ restart: true });
  const button = await screen.getByTestId('composeButton').boundingBox();
  expect(button).not.toBeNull();
  await screen.tapAt({ x: (button?.x ?? 0) + (button?.width ?? 0) / 2, y: (button?.y ?? 0) + (button?.height ?? 0) / 2 });
  await expect(screen.getByTestId('sendComposeButton')).toBeVisible();
  await screen.getByTestId('cancelComposeButton').tap();
  await expect(screen.getByTestId('folderInbox')).toBeVisible();
  await screen.getByTestId('homeMailScroll').scrollTo('bottom');
  await screen.getByTestId('homeMailScroll').scrollTo('top');
  await expect(screen.getByTestId('folderInbox')).toBeInViewport();
  await screen.swipe({ direction: 'up', distance: 0.5 });
  await screen.swipe({ direction: 'down', distance: 0.5 });
  await expect(screen.getByTestId('mailSearchInput')).toBeInViewport();
});

test('takes a screenshot of the display', mail, async ({ app, screen }) => {
  await app.open({ restart: true });
  const file = await screen.screenshot('home');
  expect(existsSync(file)).toBe(true);
});

test('reports the device and the app in metadata', mail, async ({ app, context }) => {
  await app.open({ restart: true });
  expect(context.platform).toBe('harmonyos');
  expect(context.metadata.bundleName).toBe(bundle);
  expect(context.metadata.device.length).toBeGreaterThan(0);
  expect(context.metadata.os).toMatch(/API \d+/);
});

test('closes and reopens the app, and fails a read while it is closed', mail, async ({ app, screen }) => {
  await app.open({ restart: true });
  await expect(screen.getByTestId('mailSearchInput')).toBeVisible();
  await app.close();
  await expect(screen.getByTestId('mailSearchInput').isVisible()).rejects.toThrow();
  await app.open();
  await expect(screen.getByTestId('mailSearchInput')).toBeVisible();
});

test('clears the app data and leaves the app closed', mail, async ({ app, screen, context }) => {
  await app.open({ restart: true });
  await screen.getByTestId('composeButton').tap();
  await screen.getByTestId('composeSubjectInput').fill('a draft to erase');
  await context.storage.clear();
  await expect(screen.getByTestId('mailSearchInput').isVisible()).rejects.toThrow();
  await app.open();
  await expect(screen.getByTestId('mailSearchInput')).toBeVisible();
});

test('collects what the app writes to the system log', mail, async ({ app, screen }) => {
  await app.open({ restart: true });
  await expect(screen.getByTestId('mailSearchInput')).toBeVisible();
  // The log reaches the test through a stream of the device's, a moment after the app writes it.
  await expect.poll(async () => (await app.logs.snapshot()).length).toBeGreaterThan(0);
});

const settings = { targets: ['harmonyos-settings'] };

test('reads the Settings app by role and id', settings, async ({ app, screen }) => {
  await app.open({ restart: true });
  await expect(screen.getByText('设置', { exact: true })).toBeVisible();
  await expect(screen.getByRole('searchbox')).toBeVisible();
  await expect(screen.getByTestId('wifi_entry')).toBeVisible();
  await expect(screen.getByTestId('about_device')).toBeVisible();
  // On the unfolded screen Settings shows two panes, so the list is the one holding the WLAN row.
  const list = screen.getByRole('list').filter({ has: screen.getByTestId('wifi_entry') });
  await expect(list).toBeVisible();
  expect(await list.getByRole('listitem').count()).toBeGreaterThan(5);
});

test('goes back with the device key', settings, async ({ app, screen }) => {
  await app.open({ restart: true });
  await screen.getByTestId('about_device').tap();
  await expect(screen.getByText('关于本机', { exact: true })).toBeVisible();
  await screen.back();
  // On the cover screen Back returns to the list; on the unfolded screen the system closes Settings from its About page.
  const returned = await screen.getByTestId('about_device').isVisible().catch(() => false);
  if (returned) {
    await expect(screen.getByText('设置', { exact: true })).toBeVisible();
  } else {
    await expect(screen.getByTestId('about_device').isVisible()).rejects.toThrow();
  }
});

test('scrolls a list until a row is in view', settings, async ({ app, screen }) => {
  await app.open({ restart: true });
  const list = screen.getByRole('list').filter({ has: screen.getByTestId('wifi_entry') });
  await list.scrollTo('bottom');
  await expect(screen.getByRole('listitem').last()).toBeInViewport();
  await list.scrollTo('top');
  await expect(screen.getByTestId('wifi_entry')).toBeInViewport();
});
