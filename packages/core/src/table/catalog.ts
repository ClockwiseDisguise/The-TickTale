/** Public add-ons stay outside the script's assignable role pool. */
function entry(icon: string, name: string, text: string, source: string, alias = '', startingVotes?: number) {
  return { id: icon.toLowerCase(), icon, name, text, source, alias, startingVotes };
}

const travelers = [
 entry('Bureaucrat','官员','每晚选择另一名玩家，次日他的投票按三票计算。','暗流涌动'),
 entry('Thief','窃贼','每晚选择另一名玩家，次日他的投票按负票计算。','暗流涌动'),
 entry('Gunslinger','枪手','当天第一次处决投票后，可以击杀一名刚才投票的玩家。','暗流涌动'),
 entry('Scapegoat','替罪羊','同阵营玩家被处决时，说书人可以让你代替他被处决。','暗流涌动'),
 entry('Beggar','乞丐','你只能用死者赠送的投票标记投票，并得知赠票者的阵营。你不会醉酒或中毒。','暗流涌动','',0),
 entry('Apprentice','学徒','入场首夜，按阵营获得一项镇民或爪牙能力。','黯月初升'),
 entry('Bonecollector','集骨者','每局一次，夜里让一名死者恢复能力到下个黄昏。','梦殒春宵'),
 entry('Judge','法官','每局一次，在他人发起的提名投票中，你可以决定立即处决或让提名失败。','黯月初升'),
 entry('Matron','女舍监','玩家只能与邻座私聊。每天你可以让最多三组玩家互换座位。','黯月初升'),
 entry('Voudon','巫毒师','只有你与死者可以投票，死者不消耗投票标记。一票即可达到处决门槛。','黯月初升'),
 entry('Bishop','主教','由说书人负责提名，每天至少提名一名不同阵营的玩家。','黯月初升'),
 entry('Deviant','怪咖','如果今天表现得足够有趣，即使流放通过，你也可能不会死亡。','梦殒春宵'),
 entry('Barista','咖啡师','使一名玩家清醒健康并获得正确信息，或让他多用一次能力。','梦殒春宵'),
 entry('Harlot','流莺','夜访一名愿意接受拜访的玩家，得知其角色，双方都有死亡风险。','梦殒春宵'),
 entry('Butcher','屠夫','当日首次处决后，你可以再发起一次提名。','梦殒春宵'),
 entry('Gangster','黑帮','白天可与一位存活邻座商议，合力杀死另一位存活邻座。','实验性角色'),
 entry('Cacklejack','笑匠','白天选定一名玩家。今晚，说书人可能改变另一名玩家的角色。','实验性角色'),
 entry('Gnome','侏儒','与一名公开的同伴同阵营。同伴被提名时，可以杀死提名者。','实验性角色'),
 entry('Jiaohuazi','叫花子','白天向另一名玩家乞讨，可能暂时获得对方指定的非恶魔角色能力。','华灯初上'),
];
const fabled = [
 entry('Sentinel','哨兵','初始外来者人数可以比常规配置多一人或少一人。','自定义游戏'),
 entry('Angel','天使','新手玩家死亡时，造成其死亡的主要责任人可能受到惩罚。','任意游戏'),
 entry('Ferryman','摆渡人','最后一天，所有死者重新获得一枚投票标记。','任意游戏'),
 entry('Doomsayer','末日预言者','至少四人存活时，存活玩家可呼唤末日，令同阵营的一人死亡。','任意游戏'),
 entry('Fiddler','小提琴手','僵局时，恶魔秘密选一名对手，全体投票决定谁获胜。','任意游戏'),
 entry('Toymaker','玩具匠','邪恶阵营互相认识，恶魔需要选择一个夜晚放弃攻击。','任意游戏'),
 entry('Buddhist','佛教徒','每天开始时，可以请老玩家先静默两分钟。','任意游戏'),
 entry('Revolutionary','革命者','一对相邻玩家始终同阵营。说书人可以让其中一人有一次异常登记。','任意游戏'),
 entry('Hellslibrarian','地狱藏书员','说书人要求安静时，继续讲话的玩家可能受到惩罚。','任意游戏'),
 entry('Fibbin','骗人精','每局可让一名善良玩家收到一次错误信息。','自定义游戏'),
 entry('Duchess','公爵夫人','白天可供玩家拜访。夜里告知来访者中邪恶玩家的人数，其中一人信息有误。','自定义游戏'),
 entry('Spiritofivory','圣洁之魂','限制额外加入邪恶阵营的玩家人数。','自定义游戏'),
 entry('Djinn','灯神','公布本局相克角色组合所采用的特殊规则。','自定义游戏','相克'),
 entry('Deusexfiasco','失败的上帝','说书人可在游戏中犯错，发现后承认并处理。','任意游戏'),
 entry('Qilin','麒麟','说书人秘密设定幸运条件，幸运玩家可能获得好处。','华灯初上'),
 entry('Shelingchengzhi','赦令承旨','允许角色能力选取通常受限的目标。','山雨欲来'),
];

export const tableRoles = [
  ...travelers.map(role => ({ ...role, category: 'traveler' as const })),
  ...fabled.map(role => ({ ...role, category: 'fabled' as const })),
] as const;

export const tableRole = (id: string) => tableRoles.find(role => role.id === id);
export const MAX_TRAVELERS = 5;
