import { defineConfig } from 'vite';

export default defineConfig({
  publicDir: '../../public',
  server: { port: 5173, strictPort: true },
  build: { target: 'es2022' },
});
