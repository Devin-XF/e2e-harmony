import type { E2EConfig } from 'e2e';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { harmony } from '@e2e-dev/harmony';

/**
 * The HarmonyOS engine against apps on the one device `hdc list targets`
 * names: the mail demo app the engine was developed against
 * (`E2E_HARMONY_APP`, installed with `E2E_HARMONY_APP_PATH` when given), the
 * device's own Settings, and the Notes example app
 * (`E2E_NOTES_HAP`, the signed package a build wrote). `E2E_HARMONY_DEVICE`
 * names the device when several are connected.
 *
 * Tests with agent steps call the model of `E2E_LLM_BASE_URL` (an
 * OpenAI-compatible endpoint) with the key of `E2E_LLM_API_KEY`; without
 * them those tests fail and the deterministic ones run.
 */
const bundleId = process.env.E2E_HARMONY_APP ?? 'com.example.uitest_project';
const device = process.env.E2E_HARMONY_DEVICE;
const llm = process.env.E2E_LLM_BASE_URL === undefined ? undefined : createOpenAICompatible({ name: 'gateway', baseURL: process.env.E2E_LLM_BASE_URL, apiKey: process.env.E2E_LLM_API_KEY });

export default {
  tests: 'tests/**/*.e2e.ts',
  // A layout dump of this device takes one to two seconds, longer on a loaded machine: an action reads the screen before and after its input.
  actionTimeout: 30_000,
  ...(llm === undefined ? {} : { agents: { default: { model: llm.chatModel(process.env.E2E_LLM_MODEL ?? 'doubao-seed-2.1-pro') } } }),
  targets: [
    {
      name: 'harmonyos-mail',
      engine: harmony({ device }),
      app: { bundleId, ...(process.env.E2E_HARMONY_APP_PATH === undefined ? {} : { appPath: process.env.E2E_HARMONY_APP_PATH }) },
    },
    {
      name: 'harmonyos-settings',
      engine: harmony({ device }),
      app: { bundleId: 'com.huawei.hmos.settings' },
    },
    {
      name: 'harmonyos-notes',
      engine: harmony({ device }),
      app: { bundleId: 'com.example.e2enotes', ...(process.env.E2E_NOTES_HAP === undefined ? {} : { appPath: process.env.E2E_NOTES_HAP }) },
    },
  ],
  // One device: each worker would drive the same screen.
  workers: 1,
} satisfies E2EConfig;
