import { PGlite } from '@electric-sql/pglite';
import { it, expect } from 'vitest';
import { migrateBefore, applyMigration } from './migration-test-kit.js';

it('回填按发牌和座位证据识别中途入座的游客，未采集的操作时长不补零', async () => {
  const db = new PGlite();
  try {
    await migrateBefore(db, 54);
    await db.exec(`
      insert into game_records (game_id, room_id, started_at, source, status, guest_archive, deal) values
        ('late','111111',1000,'room','running',true,'{"seatCount":5,"scriptName":"test"}'),
        ('draft','222222',2000,'room','interrupted',true,null),
        ('noevents',null,3000,'live-storytelling','interrupted',false,'{"seatCount":7,"scriptName":"empty"}');
      insert into game_archive_participants (game_id, actor_id, kind, actor_type, account_id, seat, alive)
        select 'late', 'p'||i,'player','human','p'||i,i,i<=3 from generate_series(1,5) i;
      insert into game_archive_participants (game_id, actor_id, kind, actor_type, account_id, seat, alive)
        values ('late','guest-9','player','human','guest-9',6,true);
      insert into game_archive_events (game_id,id,event_order,payload) values
        ('late','n',1,'{"kind":"journal","entry":{"day":2,"event":{"type":"nomination.made"}}}');
    `);
    await applyMigration(db, 54);
    await applyMigration(db, 55);
    await applyMigration(db, 55);
    const read = async (id: string) => (await db.query<{ deal: unknown }>(
      'select deal from game_records where game_id=$1',[id])).rows[0]!.deal;
    const deal = await read('late');
    expect(deal).toMatchObject({ guest: { identity:'mixed', codes:[] }, depth: { day:2, nominations:1, alive:3, reachedThree:true } });
    expect(deal).not.toHaveProperty('activity');
    expect(await read('draft')).toBeNull();
    expect(await read('noevents')).not.toHaveProperty('depth');
  } finally { await db.close(); }
}, 30_000);
