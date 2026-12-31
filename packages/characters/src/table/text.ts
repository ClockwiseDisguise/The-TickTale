import { demonNotice, tableClaim, tableFactSeats, tableRole, type GameInformation, type JournalEvent } from '@ticktale/core';

type Name = (seat: number) => string;
type Announcement = Extract<JournalEvent, { type: 'ability.announced' }>;
type Claim = Extract<JournalEvent, { type: 'public.claim' }>['claim'];
type Choice = Extract<JournalEvent, { type: 'choice.made' | 'choice.passed' }>;

export const tableAbilityNames: Record<string, string> = {
  voteWeight: '调整次日票权', shootVoter: '向举手者开枪', donateVote: '赠送投票标记',
  visit: '夜间拜访', passAttack: '放弃攻击',
};

/** 声明只表示意图。实际赠票、换座、同意、死亡均由独立事件证明。 */
export function tableClaimText(claim: Claim, actor: string, name: Name, showRole = false) {
  const data = tableClaim(claim);
  if (!data) return;
  const { kind, target } = data;
  const role = tableRole(kind)!.name;
  if (!data.valid) return actor + '声明使用' + role + '的能力。';
  const to = target ? name(target) : '';
  const as = showRole ? '' : '以' + role + '身份';
  switch (kind) {
    case 'beggar': return actor + '提出将一枚投票标记赠给' + to + '。';
    case 'gangster': return actor + as + '选择击杀' + to + '。';
    case 'jiaohuazi': return actor + as + '向' + to + '乞讨能力。';
    case 'cacklejack': return actor + as + '选择让' + to + '免于今晚的角色变更。';
    case 'matron': return actor + as + '发起换座。';
    case 'duchess': return actor + '拜访了公爵夫人。';
    case 'doomsayer': return actor + '呼唤末日。';
  }
}

export function tableAnnouncement(event: Announcement, name: Name) {
  const fact = event.fact;
  const seats = tableFactSeats(fact);
  if (!fact || !seats) return;
  const { value, key, seat } = fact;
  const who = name(seat);
  const other = typeof value === 'number' && value > 0 ? name(value) : '说书人';
  const role = (key === 'table.arrive' || key === 'table.edit') && typeof value === 'string' && tableRole(value)?.name;
  switch (key) {
    case 'table.arrive': return role ? who + '以旅行者「' + role + '」入座。' : event.text;
    case 'table.leave': return who + '已离席。';
    case 'table.edit': return role ? who + '的旅行者角色改为' + role + '。' : event.text;
    case 'table.move': return who + '移至' + other + '的顺时针下一席。';
    case 'table.exile': return other + '发起了对' + who + '的流放表决。';
    case 'table.exileResult':
      if (value && typeof value === 'object' && !Array.isArray(value) && typeof value.votes === 'number')
        return '对' + who + '的流放有 ' + value.votes + ' 人支持，' +
          (!value.passed ? '未通过。' : value.killed ? '流放通过。' : '流放通过，但该玩家没有死亡。');
      return event.text;
    case 'table.swap': return '女舍监让' + who + '和' + other + '互换了座位。';
    case 'table.consent': return who + '同意黑帮击杀' + other + '。';
    case 'table.friend': return '侏儒' + who + '与' + other + '的起始阵营相同。';
    case 'table.pair': return '革命者指定' + who + '与' + other + '始终同阵营。';
    case 'table.protected': return '天使保护' + seats.map(name).join('、') + '。';
    case 'table.silent': return '佛教徒提醒' + seats.map(name).join('、') + '在接下来两分钟保持安静。';
    case 'table.finalists': return '小提琴手发起决胜，请全体玩家在' + seats.map(name).join('和') + '中选择赢家。';
    case 'table.shot': return '枪手选择向' + who + '开枪。';
    case 'table.judge': return '法官决定' + (value === 'pardon' ? '让对' + who + '的提名无效。' : '立即处决' + who + '。');
    case 'voteTokenDonated': return who + '将一枚投票标记赠给了' + other + '。';
  }
}

export function tableChoiceText(event: Choice, who: string, targets: string) {
  if (event.grantedByOther || event.choiceContext || event.type === 'choice.made' && !targets) return;
  const pass = event.type === 'choice.passed';
  switch (event.displayRole.toLowerCase()) {
    case 'bureaucrat': return who + '选择让' + targets + '次日的票数按三倍计算';
    case 'thief': return who + '选择让' + targets + '次日的票数取反';
    case 'gunslinger': return who + (pass ? '放弃开枪' : '选择向' + targets + '开枪');
    case 'bonecollector': return who + (pass ? '保留了恢复死者能力的机会' : '选择让' + targets + '恢复能力至下个黄昏');
    case 'harlot': return who + '选择拜访' + targets;
    case 'butcher': return who + (pass ? '放弃追加提名' : '追加提名' + targets);
    case 'matron': return who + (pass ? '结束了今天的换座' : '选择让' + targets + '互换座位');
    case 'gnome': return who + (pass ? '放弃击杀提名者' : '选择击杀提名者' + targets);
  }
}

export function tableInformation(message: GameInformation, name: Name) {
  if (message.type === 'teamRecognition' && demonNotice(message))
    return '恶魔是' + message.demons.map(p => name(p.seat)).join('、') + '。';
}

export function tableNoticeClause(text: string, role: string | undefined, name: Name, self: boolean) {
  const plain = text.replace(/。+$/u, '');
  // 只识别固定的系统回执，麒麟等自由输入保留原意。
  if (role?.toLowerCase() === 'harlot') {
    const match = /^(\d+) 号拒绝了你的拜访$/.exec(plain);
    if (match) return name(Number(match[1])) + (self ? '拒绝了你的拜访' : '拒绝了拜访');
  }
  if (!self && role?.toLowerCase() === 'barista') return plain.replace(/^咖啡师让你/, '咖啡师让其');
  if (!self && role?.toLowerCase() === 'angel') return plain.replace(/^天使禁止你/, '天使禁止其');
  return plain;
}
