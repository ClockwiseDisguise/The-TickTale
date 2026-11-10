import assert from 'node:assert/strict';
import { randomInt, createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { access, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const tables = ['accounts', 'friend_requests', 'friendships', 'game_records', 'account_game_results', 'account_stats', 'account_role_stats', 'invitation_codes'];
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const canonical = value => value && typeof value === 'object'
  ? Array.isArray(value) ? value.map(canonical) : Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]))
  : value;
const ordered = rows => rows.map(row => JSON.stringify(canonical(row))).sort();
async function exists(path) { try { await access(path); return true; } catch { return false; } }

/** One-off stopped-service rebuild. No credentials or row contents enter its report. */
export async function rebuildInvitations({ root, dataDir, oldDir, newDir }) {
  assert(resolve(dataDir).startsWith(resolve(root) + '/.data/') || resolve(dataDir).startsWith(resolve(root) + '\\.data\\'));
  assert.equal(await exists(oldDir), false, 'Original database backup directory already exists');
  assert.equal(await exists(newDir), false, 'Replacement database directory already exists');
  const require = createRequire(join(root, 'packages/persistence/package.json'));
  const { PGlite } = require('@electric-sql/pglite');
  const { drizzle } = require('drizzle-orm/pglite');
  const { migrate } = require('drizzle-orm/pglite/migrator');
  const original = new PGlite(dataDir);
  const replacement = new PGlite(newDir);
  let migrated = 0;
  let report;
  try {
    const actualTables = (await original.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows.map(row => row.tablename);
    assert.deepEqual(actualTables, [...tables].sort(), 'Unexpected public tables; refusing to omit data');
    const input = {};
    for (const table of tables) input[table] = (await original.query(`SELECT row_to_json(t)::text AS data FROM "${table}" t`)).rows.map(row => JSON.parse(row.data));
    const codes = new Set(input.invitation_codes.map(row => row.code).filter(Boolean));
    for (const row of input.invitation_codes) {
      if (row.code === null) {
        let code;
        do { code = Array.from({ length: 10 }, () => alphabet[randomInt(alphabet.length)]).join(''); } while (codes.has(code));
        row.code = code;
        codes.add(code);
        migrated++;
      }
      delete row.registration_token_hash;
      delete row.registration_invitation_id;
      assert.match(row.code, /^[A-HJ-NP-Z2-9]{10}$/);
    }
    await migrate(drizzle(replacement), { migrationsFolder: join(root, 'packages/persistence/migrations') });
    await replacement.transaction(async tx => {
      for (const table of tables) if (input[table].length) {
        await tx.query(`INSERT INTO "${table}" SELECT * FROM json_populate_recordset(NULL::"${table}", $1::json)`, [JSON.stringify(input[table])]);
      }
    });
    const counts = {};
    const hashes = {};
    for (const table of tables) {
      const output = (await replacement.query(`SELECT row_to_json(t)::text AS data FROM "${table}" t`)).rows.map(row => JSON.parse(row.data));
      assert.deepEqual(ordered(output), ordered(input[table]), `Business data changed in ${table}`);
      counts[table] = output.length;
      hashes[table] = createHash('sha256').update(JSON.stringify(ordered(output))).digest('hex');
    }
    const columns = (await replacement.query("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='invitation_codes' ORDER BY ordinal_position")).rows.map(row => row.column_name);
    assert(!columns.includes('registration_token_hash'));
    assert(!columns.includes('registration_invitation_id'));
    assert.equal((await replacement.query('SELECT count(*)::int AS n FROM invitation_codes WHERE code IS NULL')).rows[0].n, 0);
    const migrations = (await replacement.query('SELECT created_at FROM drizzle.__drizzle_migrations ORDER BY created_at')).rows;
    assert.equal(migrations.length, 13);
    assert.equal(Number(migrations.at(-1).created_at), 1794327635538);
    await migrate(drizzle(replacement), { migrationsFolder: join(root, 'packages/persistence/migrations') });
    report = { assignedCodes: migrated, counts, hashes, columns, migrations: migrations.map(row => Number(row.created_at)) };
  } finally { await Promise.all([original.close(), replacement.close()]); }
  await rename(dataDir, oldDir);
  try { await rename(newDir, dataDir); }
  catch (error) { await rename(oldDir, dataDir); throw error; }
  // Open the exact installed directory again, exercising persistence and migration idempotence.
  const reopened = new PGlite(dataDir);
  try {
    await migrate(drizzle(reopened), { migrationsFolder: join(root, 'packages/persistence/migrations') });
    assert.equal((await reopened.query('SELECT count(*)::int AS n FROM invitation_codes')).rows[0].n, report.counts.invitation_codes);
  } finally { await reopened.close(); }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = '/home/admin/ticktale';
  const scratch = '/home/admin/.ticktale-maintenance';
  const { dataDir } = JSON.parse(await readFile(`${scratch}/metadata.json`, 'utf8'));
  if (process.argv[2] === 'verify-backup') {
    const require = createRequire(join(root, 'packages/persistence/package.json'));
    const { PGlite } = require('@electric-sql/pglite');
    const client = new PGlite(`${scratch}/backup-check/.data/ticktale`);
    try {
      const report = JSON.parse(await readFile(`${scratch}/cleanup-report.json`, 'utf8'));
      for (const table of tables) {
        const rows = (await client.query(`SELECT row_to_json(t)::text AS data FROM "${table}" t`)).rows.map(row => JSON.parse(row.data));
        assert.equal(createHash('sha256').update(JSON.stringify(ordered(rows))).digest('hex'), report.hashes[table], `Backup mismatch: ${table}`);
      }
      console.log('CLEAN_BACKUP_RESTORE_VERIFIED');
    } finally { await client.close(); }
    process.exit(0);
  }
  const report = await rebuildInvitations({ root, dataDir, oldDir: `${scratch}/original-database`, newDir: join(dirname(dataDir), 'ticktale.clean') });
  await writeFile(`${scratch}/cleanup-report.json`, JSON.stringify(report), { mode: 0o600 });
  console.log(JSON.stringify(report));
}
