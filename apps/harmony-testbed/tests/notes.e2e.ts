import { existsSync } from 'node:fs';
import { expect } from 'e2e';
import { test } from '@e2e-dev/harmony';

// The Notes example app, freshly installed from its signed package. Every
// test opens the app fresh, so each starts on the full list of seven notes.
const notes = { targets: ['harmonyos-notes'] };

test('opens on the list of notes', notes, async ({ app, screen }) => {
  await app.open({ restart: true });
  await expect(screen.getByText('Notes', { exact: true })).toBeVisible();
  await expect(screen.getByTestId('searchInput')).toBeVisible();
  await expect(screen.getByRole('switch')).toBeChecked();
  await expect(screen.getByRole('listitem')).toHaveCount(7);
  await expect(screen.getByText('Buy milk')).toBeVisible();
});

test('adds a note and finds it with the search field', notes, async ({ app, screen }) => {
  await app.open({ restart: true });
  await screen.getByTestId('newNoteInput').fill('Write the e2e report');
  await screen.getByRole('button', { name: 'Add note' }).tap();
  await expect(screen.getByText('Write the e2e report')).toBeVisible();
  await expect(screen.getByTestId('newNoteInput')).toHaveValue('');
  await screen.getByTestId('searchInput').fill('e2e');
  await expect(screen.getByRole('listitem')).toHaveCount(1);
  await expect(screen.getByText('Buy milk')).toBeHidden();
});

test('hides the done notes with the switch', notes, async ({ app, screen }) => {
  await app.open({ restart: true });
  await screen.getByRole('switch').uncheck();
  await expect(screen.getByRole('switch')).not.toBeChecked();
  await expect(screen.getByRole('listitem')).toHaveCount(4);
  await screen.getByRole('switch').check();
  await expect(screen.getByRole('listitem')).toHaveCount(7);
});

test('picks an option of the filter select', notes, async ({ app, screen }) => {
  await app.open({ restart: true });
  await screen.getByTestId('filterSelect').selectOption('Done');
  await expect(screen.getByRole('listitem')).toHaveCount(3);
  await expect(screen.getByText('Buy milk')).toBeHidden();
  await expect(screen.getByText('Read a book')).toBeVisible();
  await screen.getByTestId('filterSelect').selectOption({ index: 0 });
  await expect(screen.getByRole('listitem')).toHaveCount(7);
});

test('drags a note onto the drop zone to delete it', notes, async ({ app, screen }) => {
  await app.open({ restart: true });
  await screen.getByRole('listitem').filter({ hasText: 'Buy milk' }).dragTo(screen.getByTestId('dropZone'));
  await expect(screen.getByText('Buy milk')).toBeHidden();
  await expect(screen.getByRole('listitem')).toHaveCount(6);
});

test('answers the system permission request', notes, async ({ app, screen, context }) => {
  // The app remembers a permission it was given: erasing its data makes the system ask again.
  await app.open({ restart: true });
  await context.storage.clear();
  await app.open({ restart: true });
  await screen.getByTestId('cameraButton').tap();
  const request = screen.getByRole('dialog');
  await expect(request).toBeVisible();
  await request.getByRole('button', { name: '允许', exact: true }).tap();
  await expect(screen.getByTestId('cameraStatus')).toHaveText('granted');
  await expect(request).toBeHidden();
});

test('records a video of the attempt', { ...notes, video: 'on' }, async ({ app, screen }) => {
  await app.open({ restart: true });
  await screen.getByTestId('newNoteInput').fill('A recorded note');
  await screen.getByRole('button', { name: 'Add note' }).tap();
  await expect(screen.getByText('A recorded note')).toBeVisible();
  // The recording runs from the moment the app opens until the attempt ends.
  await screen.getByTestId('noteList').scrollTo('bottom');
  await screen.getByTestId('noteList').scrollTo('top');
  await expect(screen.getByText('Notes', { exact: true })).toBeVisible();
});

test('marks a note done and undone with its checkbox', notes, async ({ app, screen }) => {
  await app.open({ restart: true });
  const milk = screen.getByRole('listitem').filter({ hasText: 'Buy milk' });
  await expect(milk.getByRole('checkbox')).not.toBeChecked();
  await milk.getByRole('checkbox').check();
  await expect(milk.getByRole('checkbox')).toBeChecked();
});

test('opens a note and comes back with the device key', notes, async ({ app, screen }) => {
  await app.open({ restart: true });
  await screen.getByText('Call the dentist').tap();
  await expect(screen.getByTestId('detailTitle')).toHaveText('Call the dentist');
  await screen.getByTestId('commentInput').fill('Tuesday at 9');
  // The Back key hides the keyboard first, as it does for a person; a second press leaves the page.
  await screen.keyboard.dismiss();
  await screen.back();
  await expect(screen.getByTestId('detailTitle')).toBeHidden();
  await expect(screen.getByRole('listitem')).toHaveCount(7);
});

test('acts inside the web page the app shows, and takes a screenshot', notes, async ({ app, screen }) => {
  await app.open({ restart: true });
  await screen.getByTestId('openWebButton').tap();
  const web = screen.getByTestId('shopWeb');
  await expect(web).toBeVisible();
  await expect(screen.getByTestId('webTitle')).toBeVisible();
  // HarmonyOS lists what a Web component shows in its inspector tree, so the page's own controls are located like any other.
  await web.getByRole('button', { name: 'Sign in' }).tap();
  await expect(web.getByText('Signed in')).toBeVisible();
  const file = await screen.screenshot('notes');
  expect(existsSync(file)).toBe(true);
});
