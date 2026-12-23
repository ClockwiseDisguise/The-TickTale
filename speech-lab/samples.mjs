import { createHash } from 'node:crypto';

const commentary = /解说|旁白|弹幕|底牌|私聊|上帝视角|真实身份|剧透|复盘|画外音|观众视角|UID\s*[:：]?\s*\d+|https?:\/\//iu;
const edited = /跳剪|剪辑|片段合集|精彩集锦|后期配音|AI代打|快进|中间省略/iu;
const timetable = /^(?:开局\s*)?第\s*(\d+|[一二三四五六七八九十])\s*(天|夜)(?:\s*[·-]?\s*(自由讨论|开放提名|提名辩护|投票|处决|白天结束))?$/u;

function fingerprint(events) {
  // 同一局转载可带时间偏移、不同标点或不同的点票报号顺序。
  const content = events.map(({ at, text, ...event }) => [
    event, text.normalize('NFKC').replace(/[\p{P}\s]/gu, ''),
  ]);
  return createHash('sha256').update(JSON.stringify(content)).digest('hex');
}

// 输入是已获授权、按席位标注的单局字幕。无法核对的内容留在隔离队列。
export function screenSample(input = {}) {
  const title = String(input.title ?? '').trim();
  const bvid = String(input.bvid ?? '').trim();
  const reject = reason => ({ title, bvid, accepted: false, reason, events: [], fingerprint: '' });
  if (!title || !/^BV[a-zA-Z0-9]{10}$/.test(bvid)) return reject('需要标题和有效的 BV 号');
  if (typeof input.transcript !== 'string' || !input.transcript.trim()) return reject('缺少授权转写正文');
  if (edited.test(title) || /复盘|讲解/.test(title)) return reject('疑似剪辑或复盘');

  const events = [];
  const speakers = new Set();
  let day = 0;
  let pending;
  let night = false;
  let ended = false;
  for (const raw of input.transcript.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const line = raw.trim().normalize('NFKC');
    if (edited.test(line)) return reject('存在剪辑或缺段标记');
    if (commentary.test(line)) continue;
    const stamp = line.match(/^\[?(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)\]?\s*(.+)$/);
    if (!stamp) return reject('每条公开事件需带 mm:ss 或 hh:mm:ss 时间点');
    const [, hour = '0', minute, second, body] = stamp;
    const at = (+hour * 3600 + +minute * 60 + +second) * 1000;
    if (at < events.at(-1)?.at || (+hour && +minute > 59)) return reject('时间点不连续');
    const record = (kind, text, extra) => events.push({ kind, day, at, text, ...extra });
    if (ended) return reject('出现多局或结局后仍有未标注内容，请按局拆分');
    if (body === '开局') {
      if (events.length) return reject('重复开局，请按局拆分');
      record('phase', '开局准备');
      continue;
    }
    const phase = timetable.exec(body);
    if (phase) {
      const [, number, period, stage] = phase;
      const next = Number(number) || '〇一二三四五六七八九十'.indexOf(number);
      const same = next === day;
      if ((body.startsWith('开局') && events.length) || next < 1 ||
          (!same && (next !== day + 1 || night || pending)) ||
          (same && (period === '夜' || (!night && !stage)))) return reject('日程缺段或重复开局');
      day = next;
      night = period === '夜';
      record('phase', '第' + day + period + (stage ? ' · ' + stage : ''));
      continue;
    }
    if (!day) return reject('缺少第1天或第1夜的开局标记');
    if (/^(?:游戏|对局)结束|^(?:善良|邪恶)(?:阵营)?(?:获胜|胜利)$/.test(body)) {
      ended = true;
      record('phase', '对局结束');
      continue;
    }
    const death = body.match(/^([1-8])号\s*(死亡|被处决)[。.]?$/);
    if (death) {
      record('death', death[1] + '号' + death[2], { seat: +death[1] });
      continue;
    }
    if (night) return reject('夜间出现非公开内容');
    const speech = body.match(/^([1-8])\s*号\s*:\s*(.+)$/);
    const nomination = body.match(/^([1-8])号\s*提名\s*([1-8])号[。.]?$/);
    const vote = body.match(/^投票\s*([1-8])号\s*:\s*(.+)$/);
    if (speech) {
      if (/游戏结束|阵营获胜|最终赢家|揭晓答案/.test(speech[2])) continue;
      speakers.add(+speech[1]);
      const text = raw.match(/号\s*[:：]\s*(.*)$/u)?.[1].trim() ?? speech[2];
      record('speech', text, { seat: +speech[1] });
    } else if (nomination && !pending) {
      pending = +nomination[2];
      record('nomination', body, { seat: +nomination[1], target: pending });
    } else if (vote && pending === +vote[1]) {
      const ids = vote[2].replaceAll('号', '').trim();
      const voters = /^(无|无人|0票)$/.test(ids) ? [] : ids.split(/\s*[,、\s]\s*/).map(Number).sort();
      if (voters.some(n => !Number.isInteger(n) || n < 1 || n > 8) || new Set(voters).size !== voters.length) {
        return reject('票型重复或座位无法核对');
      }
      record('vote', pending + '号获' + voters.length + '票', { target: pending, voters });
      pending = undefined;
    } else {
      return reject('存在未标注行、座位无法核对或提名与投票不对应');
    }
  }
  if (!ended || pending || !events.some(e => e.kind === 'vote')) return reject('缺少成对提名投票或结局');
  if (speakers.size !== 8) return reject('无法从公开发言核对八个座位');
  return { title, bvid, accepted: true, events, fingerprint: fingerprint(events), reason: '八席、日程、提名票型与结局已核对' };
}
