import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { normalizePath, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { contentAssetPaths } from '@ticktale/content/assets';
import type { ReadingSection, RoleWikiDetail } from '@ticktale/content/knowledge/full';

// Only the standalone reader may preview a separate snapshot of this edition.
function localWiki(): Plugin | undefined {
  const { knowledgeManifest, fullRoleDirectory, localWikiDirectory } = contentAssetPaths();
  const manifest: { version: string } = JSON.parse(readFileSync(knowledgeManifest, 'utf8'));
  const file = new URL(manifest.version + '.json', localWikiDirectory);
  if (!existsSync(file)) return;
  const bundle: { version: string; roles: Record<string, { revisionId: number; sections: ReadingSection[] }> } =
    JSON.parse(readFileSync(file, 'utf8'));
  if (bundle.version !== manifest.version) throw Error('Local Wiki version mismatch');
  const prefix = normalizePath(fileURLToPath(fullRoleDirectory));
  return {
    name: 'ticktale-local-wiki', enforce: 'pre',
    load(id) {
      const path = normalizePath(id.split('?')[0]!);
      if (!path.startsWith(prefix) || !path.endsWith('.json')) return;
      const roleId = path.slice(prefix.length, -5);
      const detail: RoleWikiDetail = JSON.parse(readFileSync(path, 'utf8'));
      const local = bundle.roles[roleId];
      if (!local?.sections.length || local.revisionId !== detail.source.revisionId) throw Error('Local Wiki mismatch: ' + roleId);
      return JSON.stringify({ ...detail, readingSections: local.sections });
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: mode === 'wiki-reading' ? [localWiki()] : [],
  // The default (cores - 1) forks starve lazy chunks and layout measurements of
  // their 1s findBy timeout; 4 workers keeps the suite green on 22-core hosts.
  test: { maxWorkers: 4 },
  publicDir: '../../public',
  server: { port: 5173, strictPort: true, proxy: {
    '/api': { target: 'http://127.0.0.1:8787' },
    '/ws': { target: 'ws://127.0.0.1:8787', ws: true },
  } },
  build: {
    target: 'es2022',
    rollupOptions: {
      onwarn(warning, warn) {
        // Zod's prose mentions PURE markers; Rollup already removes these comments.
        const zodCore = /\/node_modules\/zod\/v4\/core\/(?:regexes|util)\.js$/.test(normalizePath(warning.id ?? ''));
        const prose = warning.message.includes('Anchors a pattern source.') || warning.message.includes('Wrapped in a `@__PURE__` IIFE');
        if (warning.code === 'INVALID_ANNOTATION' && zodCore && prose) return;
        warn(warning);
      },
      input: (mode === 'wiki-reading' ? ['./wiki-reading.html'] : ['./index.html', './wiki-reading.html', './clock-lobby-preview.html'])
        .map(path => fileURLToPath(new URL(path, import.meta.url))),
    },
  },
}));
