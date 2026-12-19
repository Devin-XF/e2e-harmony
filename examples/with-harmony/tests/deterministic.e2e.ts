import { existsSync } from 'node:fs';
import { expect } from 'e2e';
import { test } from '@e2e-dev/harmony';

// Deterministic tests: no model and no key. Every test opens the app fresh,
// so each starts on the full list of notes.

test('opens on the list of notes', async ({ app, screen }) => {
  await app.open({ restart: true });
  await expect(screen.getByText('Notes', { exact: true })).toBeVisible();
  await expect(screen.getByTestId('searchInput')).toBeVisible();
  await expect(screen.getByRole('switch')).toBeChecked();
  await expect(screen.getByRole('listitem')).toHaveCount(7);
  await expect(screen.getByText('Buy milk')).toBeVisible();
});

test('adds a note and finds it with the search field', async ({ app, screen }) => {
  await app.open({ restart: true });
  await screen.getByTestId('newNoteInput').fill('Write the e2e report');
  await screen.getByRole('button', { name: 'Add note' }).tap();
  await expect(screen.getByText('Write the e2e report')).toBeVisible();
  await expect(screen.getByTestId('newNoteInput')).toHaveValue('');
  await screen.getByTestId('searchInput').fill('e2e');
  await expect(screen.getByRole('listitem')).toHaveCount(1);
  await expect(screen.getByText('Buy milk')).toBeHidden();
});

test('hides the done notes with the switch', async ({ app, screen }) => {
  await app.open({ restart: true });
  await screen.getByRole('switch').uncheck();
  await expect(screen.getByRole('switch')).not.toBeChecked();
  await expect(screen.getByRole('listitem')).toHaveCount(4);
  await expect(screen.getByText('Read a book')).toBeHidden();
  await screen.getByRole('switch').check();
  await expect(screen.getByRole('listitem')).toHaveCount(7);
});

test('picks an option of the filter select', async ({ app, screen }) => {
  await app.open({ restart: true });
  await screen.getByTestId('filterSelect').selectOption('Done');
  await expect(screen.getByRole('listitem')).toHaveCount(3);
  await expect(screen.getByText('Buy milk')).toBeHidden();
});

test('drags a note onto the drop zone to delete it', async ({ app, screen }) => {
  await app.open({ restart: true });
  await screen.getByRole('listitem').filter({ hasText: 'Buy milk' }).dragTo(screen.getByTestId('dropZone'));
  await expect(screen.getByText('Buy milk')).toBeHidden();
  await expect(screen.getByRole('listitem')).toHaveCount(6);
});

test('answers the system permission request', async ({ app, screen, context }) => {
  // The app remembers a permission it was given: erasing its data makes the system ask again.
  await app.open({ restart: true });
  await context.storage.clear();
  await app.open({ restart: true });
  await screen.getByTestId('cameraButton').tap();
  const request = screen.getByRole('dialog');
  await expect(request).toBeVisible();
  await request.getByRole('button', { name: '允许', exact: true }).tap();
  await expect(screen.getByTestId('cameraStatus')).toHaveText('granted');
});

test('acts inside the web page the app shows', async ({ app, screen }) => {
  await app.open({ restart: true });
  await screen.getByTestId('openWebButton').tap();
  const web = screen.getByTestId('shopWeb');
  await expect(web).toBeVisible();
  await web.getByRole('button', { name: 'Sign in' }).tap();
  await expect(web.getByText('Signed in')).toBeVisible();
});

test('marks a note done and undone with its checkbox', async ({ app, screen }) => {
  await app.open({ restart: true });
  const milk = screen.getByRole('listitem').filter({ hasText: 'Buy milk' });
  await expect(milk.getByRole('checkbox')).not.toBeChecked();
  await milk.getByRole('checkbox').check();
  await expect(milk.getByRole('checkbox')).toBeChecked();
  await milk.getByRole('checkbox').uncheck();
  await expect(milk.getByRole('checkbox')).not.toBeChecked();
});

test('opens a note and comes back with the device key', async ({ app, screen }) => {
  await app.open({ restart: true });
  await screen.getByText('Call the dentist').tap();
  await expect(screen.getByTestId('detailTitle')).toHaveText('Call the dentist');
  await screen.getByTestId('commentInput').fill('Tuesday at 9');
  await expect(screen.getByTestId('commentInput')).toHaveValue('Tuesday at 9');
  await screen.back();
  await expect(screen.getByTestId('detailTitle')).toBeHidden();
  await expect(screen.getByRole('listitem')).toHaveCount(7);
});

test('scrolls the list and takes a screenshot', async ({ app, screen }) => {
  await app.open({ restart: true });
  await screen.getByTestId('noteList').scrollTo('bottom');
  await expect(screen.getByText('Plan the weekend trip')).toBeInViewport();
  await screen.getByTestId('noteList').scrollTo('top');
  await expect(screen.getByText('Notes', { exact: true })).toBeInViewport();
  const file = await screen.screenshot('notes');
  expect(existsSync(file)).toBe(true);
});
