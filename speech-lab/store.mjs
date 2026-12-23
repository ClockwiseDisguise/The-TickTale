import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';

export function check(condition, message) {
  if (!condition) throw new LabError(message);
}
export class LabError extends Error {}
export const id = () => randomUUID();
export function positive(value, max) {
  check(Number.isSafeInteger(value) && value > 0 && value <= max, '数值需要是 1 到 ' + max + ' 之间的整数');
  return value;
}
export function ledger(row, save, canSpend = () => true) {
  return {
    reserve(fen) {
      check(!row.blocked && canSpend(), '本批已暂停或终止，不能发出请求');
      positive(fen, 1_000_000_000);
      check(row.spent + row.reserved + fen <= row.budget, '余额不足，已拦截新请求');
      const hold = { id:id(), at:Date.now(), amount:fen, status:'pending' };
      row.charges.push(hold);
      row.reserved += fen;
      save();
      return actual => {
        if (hold.status !== 'pending') return;
        if (actual === null || !Number.isSafeInteger(actual) || actual < 0) {
          hold.status = 'unknown';
          row.blocked = true;
        } else {
          hold.status = 'settled';
          hold.actual = actual;
          row.reserved -= fen;
          row.spent += actual;
          if (actual > fen) row.blocked = true;
        }
        save();
      };
    },
  };
}

// Only the coordinator writes to the lab DB. A commit includes both the operation and its cost.
export function openStore(dir) {
  mkdirSync(dir, {recursive:true, mode:0o700});
  const db = new DatabaseSync(join(dir, 'lab.sqlite'));
  db.exec('PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS entries (kind TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (kind,id))');
  const write = db.prepare('INSERT INTO entries(kind,id,data) VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET data=excluded.data');
  const read = db.prepare('SELECT data FROM entries WHERE kind=? ORDER BY rowid DESC');
  const get = db.prepare('SELECT data FROM entries WHERE kind=? AND id=?');
  const list = kind => read.all(kind).map(r=>JSON.parse(r.data));
  const find = (kind,key) => {
    const record = get.get(kind,key);
    return record ? JSON.parse(record.data) : null;
  };
  const save = (kind,row) => write.run(kind,row.id,JSON.stringify(row));
  const remove = (kind,key) => db.prepare('DELETE FROM entries WHERE kind=? AND id=?').run(kind,key);
  function recover() {
    for (const row of [...list('batch'),...list('test')]) {
      const batch = Array.isArray(row.games);
      let changed = false;
      if (['running','paused','stopping'].includes(row.status)) {
        row.status = 'interrupted';
        row.reason = '上次进程中断，保留已完成的结果，不自动重发';
        if (batch) for (const game of row.games) if (game.status === 'running') game.status='interrupted';
        changed = true;
      }
      for (const hold of row.charges) if (hold.status === 'pending') {
        hold.status = 'unknown';
        row.blocked = changed = true;
      }
      if (changed) save(batch?'batch':'test',row);
    }
  }
  return {list,find,save,remove,recover,close:()=>db.close()};
}
