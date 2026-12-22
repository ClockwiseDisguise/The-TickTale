import { configDefaults, defineConfig } from 'vitest/config';

// These two projects partition the default suite; the normal test command stays unchanged.
const slowFiles = [
  "test/accounts/**",
  "test/transport/**",
  "test/simulator/**",
  "test/{avatar-frames,bubble-themes,card-backs}.test.ts",
  "test/infrastructure/{pglite,release-drain,release-bundle,account-container}.test.*",
  "test/ai-player/{room-ai-matrix,quality-full-game,five-seat-sampling,saint-counterclaim}.test.ts",
  "test/rooms/game-archive.test.ts",
  "test/storyteller/ai-host.test.ts"
];

export default defineConfig({
  test: {
    maxWorkers: 3,
    minWorkers: 1,
    isolate: true,
    projects: [
      { test: { name: 'fast', include: configDefaults.include, exclude: [...configDefaults.exclude, ...slowFiles] } },
      { test: { name: 'slow', include: slowFiles, exclude: configDefaults.exclude } },
    ],
  },
});
