import { defineConfig } from 'vitest/config';

function releaseEntryStamp(): import('vite').Plugin {
  let sharedRoomEntry = false;
  return {
    name: 'ticktale-release-entry',
    apply: 'build',
    configResolved(config) { sharedRoomEntry = config.env.VITE_SHARED_ROOM_ENTRY === 'true'; },
    transformIndexHtml() {
      return [{ tag: 'meta', attrs: { name: 'ticktale-shared-room-entry', content: String(sharedRoomEntry) }, injectTo: 'head' }];
    },
  };
}

export default defineConfig({
  plugins: [releaseEntryStamp()],
  // The default (cores - 1) forks starve lazy chunks and layout measurements of
  // their 1s findBy timeout; 4 workers keeps the suite green on 22-core hosts.
  test: { maxWorkers: 4 },
  publicDir: '../../public',
  server: { port: 5173, strictPort: true, proxy: {
    '/api': { target: 'http://127.0.0.1:8787' },
    '/ws': { target: 'ws://127.0.0.1:8787', ws: true },
  } },
  build: { target: 'es2022' },
});
