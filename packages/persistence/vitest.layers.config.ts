import { configDefaults, defineConfig } from 'vitest/config';

// These two projects partition the default suite; the normal test command stays unchanged.
const fastFiles = [
  "test/memory.test.ts",
  "test/session-store.test.ts"
];

export default defineConfig({
  test: {
    fileParallelism: false,
    isolate: true,
    projects: [
      { test: { name: 'fast', include: fastFiles, exclude: configDefaults.exclude } },
      { test: { name: 'slow', include: configDefaults.include, exclude: [...configDefaults.exclude, ...fastFiles] } },
    ],
  },
});
