import { defineConfig } from 'vitest/config';

/**
 * Unit tests drive the engine through a scripted hdc client and captured
 * layout dumps, fully in parallel, on any OS. A real device session is the
 * one `tests/device` runs against `HDC` when a device is connected.
 */
export default defineConfig({
  test: {
    testTimeout: 60_000,
    hookTimeout: 60_000,
    pool: 'forks',
    projects: [
      {
        test: {
          name: 'unit',
          include: ['tests/unit/**/*.test.ts'],
          testTimeout: 30_000,
          hookTimeout: 30_000,
          pool: 'forks',
        },
      },
    ],
  },
});
