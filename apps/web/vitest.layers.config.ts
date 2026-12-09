import { configDefaults, defineConfig } from 'vitest/config';

// These two projects partition the default suite; the normal test command stays unchanged.
const slowFiles = [
  "test/lobby/remote-account-entry.test.tsx",
  "test/account/{account-flows,page-state-refresh}.test.tsx",
  "test/single-player/single-player-page.test.tsx",
  "test/game/{original-online-ui,mobile-workbench}.test.tsx"
];

export default defineConfig({
  test: {
    maxWorkers: 4,
    isolate: true,
    projects: [
      { extends: './vite.config.ts', test: { name: 'fast', include: configDefaults.include, exclude: [...configDefaults.exclude, ...slowFiles] } },
      { extends: './vite.config.ts', test: { name: 'slow', include: slowFiles, exclude: configDefaults.exclude } },
    ],
  },
});
