import { expect } from 'e2e';
import { test } from '@e2e-dev/harmony';

// Agent tests: a model drives the app from what it reads of the screen, and
// each one ends with a check a locator makes, so a wrong claim fails the test.
// Without a model the runner cannot run an agent step: the tests skip instead of failing the run.
const skip = process.env.E2E_LLM_BASE_URL === undefined ? 'no model: set E2E_LLM_BASE_URL and E2E_LLM_API_KEY' : false;
const notes = { targets: ['harmonyos-notes'], skip };
const mail = { targets: ['harmonyos-mail'], skip };

test('the agent composes a message', mail, async ({ agent, app, screen }) => {
  await app.open({ restart: true });
  await agent.act('Open the compose page, fill the subject with "Q3 Launch Review", and type "Please confirm the release schedule." into the body.');
  await agent.assert('the subject field contains "Q3 Launch Review"');
  await expect(screen.getByTestId('composeSubjectInput')).toHaveValue('Q3 Launch Review');
  await expect(screen.getByTestId('composeBodyInput')).toHaveValue('Please confirm the release schedule.');
});

test('the agent opens a folder and reads the status', mail, async ({ agent, app, screen }) => {
  await app.open({ restart: true });
  await agent.act('Open the Inbox folder.');
  await agent.assert('the status line under the title contains "已打开"');
  await expect(screen.getByTestId('operationMessage')).toHaveText('已打开 收件箱');
});

test('the agent signs in on the web page inside the app', notes, async ({ agent, app, screen }) => {
  await app.open({ restart: true });
  await agent.act('Open the web shop page and tap the "Sign in" button of the web page.');
  await agent.assert('the web page shows the text "Signed in"');
  await expect(screen.getByTestId('shopWeb').getByText('Signed in')).toBeVisible();
});
