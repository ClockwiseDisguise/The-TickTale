import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { voiceSettings, voiceUpdate, type VoiceDashboard, type VoiceSettings, type VoiceUpdate } from '@ticktale/protocol/voice';
import type { ServerConfig } from '../../infrastructure/env.js';

type Storage = VoiceDashboard['storage'];
type Config = NonNullable<ServerConfig['voice']>;
const defaults: VoiceSettings = {
  enabled: false, scope: 'all', roomIds: [], allowSpectators: true, allowHostControl: true,
  maxRooms: 3, maxMembers: 12, warningMbps: 20,
};

async function persist(path: string, next: VoiceUpdate) {
  const temp = path + '.' + next.revision + '.tmp';
  await mkdir(dirname(path), { recursive: true });
  try {
    await writeFile(temp, JSON.stringify(next) + '\n', { flag: 'wx', mode: 0o600 });
    await rename(temp, path);
  } finally { await unlink(temp).catch(() => {}); }
}

// A single game process owns all ordinary rooms. Keep credentials out of the writable settings directory.
export function createVoicePolicy(config: Config, apply: () => void) {
  let current: VoiceUpdate = { revision: randomUUID(), settings: defaults };
  let storage: Storage = 'legacy';
  let loaded = false;
  let previous: string | undefined;
  let queue = Promise.resolve();
  function serialize<T>(operation: () => Promise<T>) {
    const result = queue.then(operation);
    queue = result.then(() => {}, () => {});
    return result;
  }

  async function load() {
    if (!loaded && config.settingsFile) {
      try {
        current = voiceUpdate.parse(JSON.parse(await readFile(config.settingsFile, 'utf8')));
        storage = 'saved';
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') storage = 'error';
      }
    }
    loaded = true;
    if (storage !== 'legacy') return;
    const text = config.roomsFile ? (await readFile(config.roomsFile, 'utf8').catch(() => '')).trim() : '*';
    if (text === previous) return;
    previous = text;
    const roomIds = text && text !== '*' ? [...new Set(text.split(/\s+/))] : [];
    const policy = voiceSettings.safeParse({ ...defaults, enabled: !!text, scope: roomIds.length ? 'selected' : 'all', roomIds });
    current = { revision: randomUUID(), settings: policy.success ? policy.data : defaults };
  }

  return {
    get current() { return current; },
    get storage() { return storage; },
    refresh() { return loaded && storage !== 'legacy' ? Promise.resolve() : serialize(load); },
    // A stop always takes priority over a stale settings form. Keep the process muted even on disk failure.
    save(input?: VoiceUpdate) {
      return serialize(async () => {
        await load();
        if (input && input.revision !== current.revision) return 'conflict' as const;
        const next = { revision: randomUUID(), settings: input?.settings ?? { ...current.settings, enabled: false } };
        if (!input) { current = next; storage = 'memory'; apply(); }
        try {
          if (config.settingsFile) await persist(config.settingsFile, next);
        } catch {
          if (!input) storage = 'error';
          return 'failed' as const;
        }
        storage = config.settingsFile ? 'saved' : 'memory';
        current = next;
        apply();
        return 'ok' as const;
      });
    },
    allowed(roomId: string) {
      const s = current.settings;
      return s.enabled && (s.scope === 'all' || s.roomIds.includes(roomId));
    },
  };
}
