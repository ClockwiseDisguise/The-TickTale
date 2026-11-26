/** Perceived role only: trigger causes and the actual scheduler stay private. */
export function roleIdle(role: string, night: number, alive = true): string {
  if (!alive) {
    if (role === 'Moonchild') return '你已死亡。若你的死亡选择窗口已开放，请在「公开声明」中公开选择一名存活玩家；若你死于夜晚，则从下一个白天开始选择。白天结束时未选择则默认选择自己。';
    return '你已死亡，通常不再主动行动；若有获授权的行动，会在这里提示。';
  }
  const firstOnly: Record<string, string> = { Washerwoman: '洗衣妇', Librarian: '图书管理员', Investigator: '调查员', Chef: '厨师' };
  if (firstOnly[role]) return night === 1 ? `${firstOnly[role]}的首夜信息将在流程到达时送达。` : '你的首夜信息已处理，之后的夜晚无需再次行动，可回看收到的信息。';
  const passive: Record<string, string> = {
    Fool: '首次免死自动结算，不会单独通知是否已经触发。',
    Tealady: '邻座保护自动结算，无需夜间操作，也不会显示实际保护结果。',
    Pacifist: '善良玩家的处决保护由说书人在结算时裁定，无需夜间操作。',
    Minstrel: '爪牙死于处决后的醉酒效果自动结算，无需夜间操作。',
    Mastermind: '额外白天与胜负由规则结算，无需夜间操作。',
    Goon: '夜间被能力选择后的醉酒和阵营变化自动结算；你会收到自己的新阵营。',
    Gossip: '请在白天通过「公开声明」选择造谣者，正式发表一条声明；夜间结果由说书人裁定。',
    Soldier: '你的士兵能力自动生效，无需主动操作；不会显示实际保护结果。',
    Saint: '你的圣徒能力在处决时由规则处理，无需夜间操作。',
    Baron: '你的男爵能力在配置时处理，无需夜间操作。',
    Recluse: '你的陌客登记由说书人处理，无需主动操作。',
    Mayor: '你的市长能力在相关结算时自动处理，无需主动操作。',
    Scarletwoman: '你的红唇女郎能力自动检查。身份发生变化时，你会收到新的角色认知。',
    Virgin: '你的贞洁者能力在首次被提名时处理，无需夜间操作。',
    Slayer: '猎手声明在白天进行，夜间无需选择目标。',
    Ravenkeeper: '通常无需操作；获得守鸦人行动授权时，会在这里提示。',
    Drunk: '请按已收到的角色认知查看能力与行动。',
    Tinker: '你的能力由说书人随时裁定，无需主动选择目标。',
    Moonchild: '你的能力在死亡后触发：白天死亡当场公开选择，夜间死亡则在下一个白天选择一名存活玩家；若他是善良的，他会在当晚死亡；白天结束前未选择则默认选择自己。',
  };
  if (passive[role]) return passive[role];
  if (night === 1 && ['Monk', 'Undertaker', 'Imp'].includes(role)) return ({ Monk: '僧侣首夜无需选择保护目标。', Undertaker: '送葬者首夜没有处决记录，无需行动。', Imp: '首夜接收邪恶互认与伪装信息，无需选择击杀目标。' } as Record<string,string>)[role]!;
  const waiting: Record<string,string> = { Empath: '共情者信息', Fortuneteller: '占卜师选人', Undertaker: '送葬者信息', Monk: '僧侣选人', Butler: '管家选择主人', Poisoner: '投毒者选人', Spy: '间谍查看', Imp: '小恶魔选人', Pukka: '普卡选人' };
  return `${waiting[role] ?? '夜间行动'}流程进行中，获得授权时会在这里提示。`;
}
