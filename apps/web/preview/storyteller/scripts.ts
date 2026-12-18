// 数组顺序即现场座次。备选角色只进剧本，不占座位。
export const rehearsals = [
  {
    id: 'oracle', name: '雾中星象', modes: 'M1 · M2 · M3',
    seats: ['fortuneteller', 'empath', 'soldier', 'poisoner', 'imp'],
    hint: '先让 4 号投毒，再看共情者的数字。占卜师查 2、3 号时，试着找出他该看到的答案。',
    starts: [
      ['poison', '投毒者选人'], ['empath', '共情者报数'], ['mark', '设置干扰项'], ['divine', '占卜师选两人'], ['show', '回看占卜结果'],
    ],
  },
  {
    id: 'borrow', name: '借来的酒杯', modes: 'M4 · M7',
    seats: ['philosopher', 'courtier', 'soldier', 'boomdandy', 'imp'],
    extra: ['empath', 'fortuneteller'],
    hint: '哲学家可获得场外共情者的能力。侍臣试试让小恶魔醉酒，或保留这次机会。',
    starts: [['philosopher', '哲学家借能力'], ['courtier', '侍臣选角色']],
  },
  {
    id: 'raven', name: '鸦声入夜', modes: 'M3 · M5',
    seats: ['ravenkeeper', 'slayer', 'soldier', 'boomdandy', 'imp'],
    hint: '第二夜让 5 号选 1 号，观察守鸦人的行动怎样插进夜序，再查 4 号的身份。',
    starts: [['attack', '小恶魔选人'], ['raven', '守鸦人死亡触发']],
  },
  {
    id: 'book', name: '密室来客', modes: 'M6',
    seats: ['slayer', 'soldier', 'mayor', 'spy', 'imp'],
    hint: '先看普通身份怎样逐座展示，再对比 4 号间谍的魔典授权、按住查看和归还。',
    starts: [['deal', '发牌后看身份'], ['spy', '授权查看魔典']],
  },
  {
    id: 'square', name: '广场十秒', modes: '白天 · 并行作答',
    seats: ['savant', 'artist', 'slayer', 'boomdandy', 'imp'],
    hint: '点「私访」直接选 1、2 号。投票中可插入 3 号猎手的声明。处决 4 号后全桌同时指认。',
    starts: [['visit', '私访与声明'], ['vote', '举手计票'], ['blast', '炸弹人倒数']],
  },
  {
    id: 'verdict', name: '三声钟响', modes: '夜晚 · 依次作答',
    seats: ['artist', 'slayer', 'savant', 'boomdandy', 'alhadikhia'],
    hint: '哈迪寂亚依次点 1、2、3 号。分别记录生、死、生，再重试三人全选生，比较结算。',
    starts: [['choose', '依次选三人'], ['fate', '逐人问生死']],
  },
] as const;

export type Rehearsal = typeof rehearsals[number];
export type Start = Rehearsal['starts'][number][0];
export function scriptOf(item: Rehearsal) {
  return {
    name: item.name, roles: [...item.seats, ...('extra' in item ? item.extra : [])],
    minPlayers: item.seats.length, maxPlayers: item.seats.length,
  };
}
