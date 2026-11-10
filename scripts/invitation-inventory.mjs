import { readFile, writeFile, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const root = '/home/admin/ticktale';
const scratch = '/home/admin/.ticktale-maintenance';
const metadata = `${scratch}/metadata.json`;
if (process.argv[2] === 'locate') {
  const pid = process.argv[3];
  if (!/^\d+$/.test(pid) || pid === '0') throw new Error('Service is not running');
  const values = (await readFile(`/proc/${pid}/environ`, 'utf8')).split('\0');
  const selected = Object.fromEntries(values.filter(value => /^(TICKTALE_STORAGE|TICKTALE_PGLITE_DATA_DIR)=/.test(value))
    .map(value => { const at = value.indexOf('='); return [value.slice(0, at), value.slice(at + 1)]; }));
  if ((selected.TICKTALE_STORAGE ?? 'pglite') !== 'pglite') throw new Error('Expected PGlite storage');
  const cwd = await realpath(`/proc/${pid}/cwd`);
  const dataDir = await realpath(resolve(cwd, selected.TICKTALE_PGLITE_DATA_DIR ?? `${root}/.data/ticktale`));
  if (!dataDir.startsWith(`${root}/.data/`)) throw new Error('Database is outside the expected application data directory');
  await writeFile(metadata, JSON.stringify({ dataDir, storage: 'pglite' }), { mode: 0o600 });
  console.log(JSON.stringify({ dataDir, storage: 'pglite' }));
} else if (process.argv[2] === 'inspect') {
  const require = createRequire(`${root}/packages/persistence/package.json`);
  const { PGlite } = require('@electric-sql/pglite');
  const client = new PGlite(`${scratch}/database`);
  try {
    const migrations = await client.query('SELECT created_at FROM drizzle.__drizzle_migrations ORDER BY created_at');
    const columns = await client.query("SELECT column_name, is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name='invitation_codes' ORDER BY ordinal_position");
    const counts = await client.query('SELECT count(*)::int AS total, count(*) FILTER (WHERE code IS NULL)::int AS without_code, count(*) FILTER (WHERE used_at IS NOT NULL)::int AS used, count(*) FILTER (WHERE revoked_at IS NOT NULL)::int AS revoked FROM invitation_codes');
    const tables = await client.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename");
    const rowCounts = {};
    for (const { tablename } of tables.rows) {
      if (!/^[a-z_]+$/.test(tablename)) throw new Error('Unexpected table name');
      rowCounts[tablename] = (await client.query(`SELECT count(*)::int AS n FROM "${tablename}"`)).rows[0].n;
    }
    console.log(JSON.stringify({ migrations: migrations.rows, columns: columns.rows, invitations: counts.rows, tables: rowCounts }));
  } finally { await client.close(); }
} else throw new Error('Expected locate or inspect');
