/** Perceived role only: trigger causes and the actual scheduler stay private. */
export function roleIdle(role: string, night: number, alive = true): string {
  if (!alive) {
    if (role === 'Moonchild') return '你已死亡。若公开选择窗口已开放，请在「公开声明」中指定一名存活玩家；若死于夜晚，则于次日白天选择。白天结束前未选则默认选择自己。';
    return '你已死亡，通常不再主动行动；若触发额外行动，将在此处提示。';
  }
  if (role === 'Grandmother') return night === 1
    ? '孙子由说书人指定。首夜会告知你该玩家及其角色，无需自行选择。'
    : '孙子信息可在下方回看，相关死亡由规则结算，无需夜间操作。';
  const firstOnly: Record<string, string> = { Washerwoman: '洗衣妇', Librarian: '图书管理员', Investigator: '调查员', Chef: '厨师', Clockmaker: '钟表匠' };
  if (firstOnly[role]) return night === 1 ? `${firstOnly[role]}的首夜信息将在轮到你时送达。` : '首夜信息已发放，后续夜晚无需行动，可随时回看历史信息。';
  const passive: Record<string, string> = {
    Fool: '首次免死自动生效，不会单独提示是否已触发。',
    Tealady: '邻座保护自动生效，无需夜间操作，也不会显示实际结果。',
    Pacifist: '善良玩家的处决保护由说书人当场裁定，无需夜间操作。',
    Minstrel: '爪牙被处决后的醉酒效果自动生效，无需夜间操作。',
    Mastermind: '额外白天与胜负由规则自动结算，无需夜间操作。',
    Goon: '夜间被能力选中后的醉酒与阵营变化自动生效，阵营改变时会收到通知。',
    Gossip: '请在白天通过「公开声明」发表造谣声明，夜间结果由说书人裁定。',
    Soldier: '你免疫恶魔的夜间击杀，无需手动操作。',
    Saint: '你的能力仅在被处决时触发，夜晚无需行动。',
    Baron: '角色配置时已自动生效，夜晚无需行动。',
    Recluse: '被查验时的阵营与角色登记由说书人处理，无需主动操作。',
    Mayor: '你的能力会在相应时机自动触发，无需主动操作。',
    Scarletwoman: '满足条件时将自动接替恶魔，届时会收到新的身份通知。',
    Virgin: '能力仅在首次被提名时触发，夜晚无需行动。',
    Slayer: '猎手能力仅在白天公开声明使用，夜晚无需操作。',
    Ravenkeeper: '平时无需操作；若你在夜晚死亡，将在此处请你查验一名玩家。',
    Drunk: '请按当前所见的角色能力查看信息并行动。',
    Artist: '请在白天通过私下拜访提出是非问题，无需夜间操作。',
    Savant: '请在白天私下拜访说书人获取信息，无需夜间操作。',
    Juggler: '请在首个白天通过「公开声明」猜测玩家角色，随后在夜间接收信息，无需夜间选人。',
    Sage: '平时无需操作；若触发能力，将收到说书人告知的两名玩家，无需自行选择。',
    Mutant: '疯狂由说书人根据白天的发言裁定，无需夜间操作。',
    Sweetheart: '死亡后的醉酒目标由说书人指定，无需自行选择。',
    Barber: '死亡后的角色交换由恶魔选择，无需你操作。',
    Klutz: '得知自己死亡后，请在白天通过「公开声明」选择一名存活玩家。',
    Eviltwin: '对立双子由说书人指定，身份信息会私下送达，无需自行选择。',
    Tinker: '你的能力由说书人随时裁定，无需主动选择目标。',
    Moonchild: '你的能力在死亡后触发：白天死亡当场公开选择，夜间死亡则在次日白天选择一名存活玩家；若其为善良，他将在当晚死亡；白天结束前未选则默认选择自己。',
  };
  if (passive[role]) return passive[role];
  if (night === 1 && ['Monk', 'Undertaker', 'Imp'].includes(role)) return ({ Monk: '僧侣首夜无需选择保护目标。', Undertaker: '送葬者首夜没有处决记录，无需行动。', Imp: '首夜接收邪恶互认与伪装信息，无需选择击杀目标。' } as Record<string,string>)[role]!;
  const waiting: Record<string,string> = { Empath: '共情者信息', Fortuneteller: '占卜师选人', Undertaker: '送葬者信息', Monk: '僧侣选人', Butler: '管家选择主人', Poisoner: '投毒者选人', Spy: '间谍查看', Imp: '小恶魔选人', Pukka: '普卡选人' };
  return `${waiting[role] ?? '夜间行动'}进行中，轮到你时将在此处提示。`;
}
