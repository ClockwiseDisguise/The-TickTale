import { fileURLToPath } from 'node:url';
import { normalizePath, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

// Vite dev serves `.json?import` as `text/javascript`, which browsers reject when
// dynamic `import()` keeps Node's `{ with: { type: 'json' } }` import attribute.
function stripDynamicJsonImportAttr(): Plugin {
  return {
    name: 'ticktale-strip-dynamic-json-attr',
    enforce: 'pre',
    apply: 'serve',
    transform(code) {
      if (!code.includes('.json') || !code.includes('with')) return;
      const next = code.replace(
        /(\bimport\s*\(\s*['"][^'"]+\.json['"])\s*,\s*\{\s*with\s*:\s*\{\s*type\s*:\s*['"]json['"]\s*\}\s*\}\s*\)/g,
        '$1)',
      );
      if (next !== code) return { code: next, map: null };
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [stripDynamicJsonImportAttr()],
  // The default (cores - 1) forks starve lazy chunks and layout measurements of
  // their 1s findBy timeout; 4 workers keeps the suite green on 22-core hosts.
  test: { maxWorkers: 4 },
  publicDir: '../../public',
  server: { port: 5173, strictPort: true, proxy: {
    '/api': { target: 'http://127.0.0.1:8787' },
    '/ws': { target: 'ws://127.0.0.1:8787', ws: true },
  } },
  build: {
    // Include WebKit when lowering dependencies' class static blocks and nested CSS.
    target: ['es2022', 'safari15.6'],
    rollupOptions: {
      output: {
        // 跨页面共用的图标原本会各自生成一个小文件，弱网开局要排队请求十几次。
        onlyExplicitManualChunks: true,
        manualChunks(id) {
          if (normalizePath(id).includes('/node_modules/lucide-react/')) return 'icons';
        },
      },
      onwarn(warning, warn) {
        // Zod's prose mentions PURE markers; Rollup already removes these comments.
        const zodCore = /\/node_modules\/zod\/v4\/core\/(?:regexes|util)\.js$/.test(normalizePath(warning.id ?? ''));
        const prose = warning.message.includes('Anchors a pattern source.') || warning.message.includes('Wrapped in a `@__PURE__` IIFE');
        if (warning.code === 'INVALID_ANNOTATION' && zodCore && prose) return;
        warn(warning);
      },
      input: (mode === 'wiki-reading' ? ['./wiki-reading.html'] : ['./index.html', './storyteller/index.html', './wiki-reading.html', './clock-lobby-preview.html'])
        .map(path => fileURLToPath(new URL(path, import.meta.url))),
    },
  },
}));
