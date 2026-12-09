import experimentalDescriptions from '../repository/descriptions.json' with { type: 'json' };

export type Category = 'townsfolk' | 'outsider' | 'minion' | 'demon';
export const roleCategoryNames: Readonly<Record<Category, string>> = {
  townsfolk: '镇民', outsider: '外来者', minion: '爪牙', demon: '恶魔',
};

export interface RoleDescription {
  readonly id: string;
  readonly name: string;
  readonly category: Category;
  readonly text: string;
}

const role = (id: string, name: string, category: Category, text: string): RoleDescription => ({ id, name, category, text });

/** Catalogue snapshot covered by the licensed Wiki mirror. */
export const publicRoleDescriptions: readonly RoleDescription[] = [
  role('Washerwoman', '洗衣妇', 'townsfolk', '在你的首个夜晚，你会得知两名玩家和一个镇民角色：这两名玩家之一是该角色。'),
  role('Librarian', '图书管理员', 'townsfolk', '在你的首个夜晚，你会得知两名玩家和一个外来者角色：其中一人是该角色（或者没有外来者在场）。'),
  role('Investigator', '调查员', 'townsfolk', '在你的首个夜晚，你会得知两名玩家和一个爪牙角色：这两名玩家之一是该角色。'),
  role('Chef', '厨师', 'townsfolk', '在你的首个夜晚，你会得知场上邻座的邪恶玩家有多少对。'),
  role('Empath', '共情者', 'townsfolk', '每个夜晚，你会得知与你邻近的两名存活玩家中有几名是邪恶的。'),
  role('Fortuneteller', '占卜师', 'townsfolk', '每个夜晚，选择两名玩家：你会得知他们之中是否有恶魔。有一名善良玩家会始终被你的能力视为恶魔。'),
  role('Undertaker', '送葬者', 'townsfolk', '每个夜晚*，你会得知今天白天死于处决的玩家的角色。'),
  role('Monk', '僧侣', 'townsfolk', '每个夜晚*，选择除你以外的一名玩家：当晚恶魔的负面能力对他无效。'),
  role('Ravenkeeper', '守鸦人', 'townsfolk', '如果你在夜晚死亡，你会被唤醒，然后选择一名玩家：你会得知他的角色。'),
  role('Virgin', '贞洁者', 'townsfolk', '第一次有玩家提名你时，如果他是镇民，他会立刻被处决。'),
  role('Slayer', '猎手', 'townsfolk', '每局游戏限一次，在白天公开选择一名玩家：如果他是恶魔，他死亡。'),
  role('Soldier', '士兵', 'townsfolk', '恶魔的负面能力对你无效。'),
  role('Mayor', '镇长', 'townsfolk', '如果只有三名玩家存活且白天没有处决，你的阵营获胜。如果你在夜晚死亡，可能有一名其他玩家代替你死亡。'),
  role('Butler', '管家', 'outsider', '每个夜晚，选择除你以外的一名玩家：明天每轮投票，他首次有效举手后你才能举手；他随后放下不影响本轮解锁。'),
  role('Drunk', '酒鬼', 'outsider', '你不知道你是酒鬼。你以为你是一个镇民角色，但其实你不是。'),
  role('Recluse', '陌客', 'outsider', '你可能被当作邪恶阵营、爪牙角色或恶魔角色，即使你已死亡。'),
  role('Saint', '圣徒', 'outsider', '如果你死于处决，你的阵营落败。'),
  role('Poisoner', '投毒者', 'minion', '每个夜晚，选择一名玩家：他在当晚和明天白天中毒。'),
  role('Spy', '间谍', 'minion', '每个夜晚，你能查看魔典。你可能被当作善良阵营、镇民或外来者角色，即使你已死亡。'),
  role('Scarletwoman', '红唇女郎', 'minion', '如果大于等于五名玩家存活且恶魔死亡，你变成那个恶魔。'),
  role('Baron', '男爵', 'minion', '会有额外的外来者在场。[+2 外来者]'),
  role('Imp', '小恶魔', 'demon', '每个夜晚*，选择一名玩家：他死亡。如果你以这种方式自杀，一名爪牙会变成小恶魔。'),
  role('Grandmother', '祖母', 'townsfolk', '在你的首个夜晚，你会得知一名善良玩家的角色。如果恶魔杀死了他，你也会死亡。'),
  role('Sailor', '水手', 'townsfolk', '每个夜晚，选择一名存活玩家：你或他之一会醉酒直到下个黄昏。你不会死亡。'),
  role('Chambermaid', '侍女', 'townsfolk', '每个夜晚，选择除你以外的两名存活玩家：你会得知他们中有几人当晚因能力被唤醒。'),
  role('Exorcist', '驱魔人', 'townsfolk', '每个夜晚*，选择一名玩家（与上个夜晚不同）：如果你选中了恶魔，他当晚不会被唤醒。'),
  role('Innkeeper', '旅店老板', 'townsfolk', '每个夜晚*，选择两名玩家：他们当晚不会死亡，但其中一人会醉酒直到下个黄昏。'),
  role('Gambler', '赌徒', 'townsfolk', '每个夜晚*，选择一名玩家并猜测他的角色：如果猜测错误，你死亡。'),
  role('Gossip', '造谣者', 'townsfolk', '每个白天，你可以公开发表一个声明。如果声明正确，当晚会有一名玩家死亡。'),
  role('Courtier', '侍臣', 'townsfolk', '每局游戏限一次，在夜晚选择一个角色：如果该角色在场，他会醉酒三天三夜。'),
  role('Professor', '教授', 'townsfolk', '每局游戏限一次，在夜晚*选择一名死亡玩家：如果他是镇民，他复活。'),
  role('Minstrel', '吟游诗人', 'townsfolk', '当一名爪牙死于处决时，除你以外所有玩家醉酒直到明天黄昏。'),
  role('Tealady', '茶艺师', 'townsfolk', '如果与你邻近的两名存活玩家是善良的，他们不会死亡。'),
  role('Pacifist', '和平主义者', 'townsfolk', '被处决的善良玩家可能不会死亡。'),
  role('Fool', '弄臣', 'townsfolk', '第一次你将要死亡时，你不会死亡。'),
  role('Tinker', '修补匠', 'outsider', '你随时可能死亡。'),
  role('Moonchild', '月之子', 'outsider', '当你得知自己死亡时，公开选择一名存活玩家（若你死于夜晚，则在下一个白天选择）：如果他是善良的，他在当晚死亡。请及时通过「公开声明」提交，白天结束时仍未选择则默认选择自己。'),
  role('Goon', '莽夫', 'outsider', '每个夜晚，第一个使用能力选择你的玩家醉酒直到下个黄昏；你的阵营转变为他的阵营。'),
  role('Lunatic', '疯子', 'outsider', '你以为你是一个恶魔，但其实你不是。恶魔知道你是谁和你每晚的选择。'),
  role('Godfather', '教父', 'minion', '在你的首个夜晚，你会得知有哪些外来者在场。如果今天有外来者死亡，你在当晚选择一名玩家：他死亡。[-1 或 +1 外来者]'),
  role('Devilsadvocate', '魔鬼代言人', 'minion', '每个夜晚，选择一名存活玩家（与上个夜晚不同）：明天他不会死于处决。'),
  role('Assassin', '刺客', 'minion', '每局游戏限一次，在夜晚*选择一名玩家：他死亡，即使他由于任何原因不会死亡。'),
  role('Mastermind', '主谋', 'minion', '如果恶魔死于处决，游戏继续一夜一天。在下一个白天被处决的玩家，其阵营落败。'),
  role('Zombuul', '僵怖', 'demon', '每个夜晚*，如果今天白天没有玩家死亡，选择一名玩家：他死亡。你第一次死亡时仍存活，但显示为死亡。'),
  role('Pukka', '普卡', 'demon', '每个夜晚，选择一名玩家：他中毒。上个夜晚被你选择的玩家死亡，然后恢复健康。'),
  role('Shabaloth', '沙巴洛斯', 'demon', '每个夜晚*，选择两名玩家：他们死亡。上个夜晚被你杀死的玩家可能有一人复活。'),
  role('Po', '珀', 'demon', '每个夜晚*，你可以选择一名玩家：他死亡。如果你上个夜晚没有选择玩家，今晚选择三名玩家：他们死亡。'),
  role('Clockmaker', '钟表匠', 'townsfolk', '在你的首个夜晚，你会得知恶魔与爪牙之间最近的距离。'),
  role('Dreamer', '筑梦师', 'townsfolk', '每个夜晚，选择除你以外的一名玩家：你会得知一个善良和一个邪恶角色，其中一个是他的角色。'),
  role('SnakeCharmer', '舞蛇人', 'townsfolk', '每个夜晚，选择一名存活玩家：如果他是恶魔，你与他交换角色和阵营，然后他中毒。'),
  role('Philosopher', '哲学家', 'townsfolk', '每局游戏限一次，在夜晚选择一个善良角色：你获得该角色的能力。如果该角色在场，他醉酒。'),
  role('Savant', '博学者', 'townsfolk', '每个白天，你可以私下询问说书人以得知两条信息：一条正确，一条错误。'),
  role('Artist', '艺术家', 'townsfolk', '每局游戏限一次，在白天私下询问说书人一个是非问题。'),
  role('Juggler', '杂耍艺人', 'townsfolk', '在你的首个白天，公开猜测至多五名玩家的角色。当晚你会得知猜测正确的数量。'),
  role('Flowergirl', '卖花女孩', 'townsfolk', '每个夜晚*，你会得知今天白天是否有恶魔投票。'),
  role('Sage', '贤者', 'townsfolk', '如果恶魔杀死了你，你会得知两名玩家：其中一人是杀死你的恶魔。'),
  role('Mathematician', '数学家', 'townsfolk', '每个夜晚，你会得知从上个黎明到现在，由于其他角色能力而未正常生效的玩家能力数量。'),
  role('Towncrier', '城镇公告员', 'townsfolk', '每个夜晚*，你会得知今天白天是否有爪牙发起过提名。'),
  role('Oracle', '神谕者', 'townsfolk', '每个夜晚*，你会得知有多少名死亡玩家是邪恶的。'),
  role('Seamstress', '女裁缝', 'townsfolk', '每局游戏限一次，在夜晚选择除你以外的两名玩家：你会得知他们是否为相同阵营。'),
  role('Sweetheart', '心上人', 'outsider', '当你死亡时，会有一名玩家开始醉酒。'),
  role('Barber', '理发师', 'outsider', '如果你死亡，当晚恶魔可以选择两名玩家交换角色。'),
  role('Klutz', '呆瓜', 'outsider', '当你得知自己死亡时，公开选择一名存活玩家：如果他是邪恶的，你的阵营落败。'),
  role('Mutant', '畸形秀演员', 'outsider', '如果你疯狂地证明自己是外来者，你可能被处决。'),
  role('Witch', '女巫', 'minion', '每个夜晚，选择一名玩家：明天他提名时死亡。如果只有三名玩家存活，你失去此能力。'),
  role('Cerenovus', '洗脑师', 'minion', '每个夜晚，选择一名玩家和一个善良角色：明天他必须疯狂地证明自己是该角色，否则可能被处决。'),
  role('Pithag', '麻脸巫婆', 'minion', '每个夜晚*，选择一名玩家和一个不在场角色：他变成该角色。如果创造恶魔，说书人决定当晚死亡。'),
  role('Eviltwin', '邪恶双子', 'minion', '你与一名善良玩家知道彼此是谁。如果善良双子被处决，邪恶获胜。双方存活时善良不能获胜。'),
  role('Fanggu', '方古', 'demon', '每个夜晚*，选择一名玩家：他死亡。首个被这种方式杀死的外来者变成邪恶方古且你代替他死亡。[+1 外来者]'),
  role('Vigormortis', '亡骨魔', 'demon', '每个夜晚*，选择一名玩家：他死亡。被你杀死的爪牙保留能力，且其邻近镇民之一中毒。[-1 外来者]'),
  role('Nodashii', '诺·达鲺', 'demon', '每个夜晚*，选择一名玩家：他死亡。与你邻近的两名镇民中毒。'),
  role('Vortox', '涡流', 'demon', '每个夜晚*，选择一名玩家：他死亡。镇民获得错误信息。如果白天无人被处决，邪恶获胜。'),
];

export const experimentalRoleDescriptions: readonly RoleDescription[] = experimentalDescriptions as readonly RoleDescription[];

export const allRoleDescriptions: readonly RoleDescription[] = [...publicRoleDescriptions, ...experimentalRoleDescriptions];

const engineRoleIdOverrides = new Map([
  ['Scarletwoman', 'scarlet-woman'],
  ['Nodashii', 'no-dashii'],
  ['Lilmonsta', 'lil-monsta'],
]);
export const canonicalRoleIds: readonly string[] = Object.freeze(allRoleDescriptions.map(({ id }) =>
  engineRoleIdOverrides.get(id) ?? id.toLowerCase(),
));

export { editionRoles } from './edition-roles.js';
export const ROLE_CATALOGUE_VERSION = 'roles-2026-12-09.1';

const byId = new Map(allRoleDescriptions.map(row => [row.id.toLowerCase(), row]));
/** The engine and illustrated catalogue use different casing and hyphenation. */
export const publicRoleDescription = (id: string) => byId.get(id.replaceAll('-', '').toLowerCase());
/** Resolve a registered engine spelling to the catalogue asset key without changing the engine ID. */
export const publicRoleAssetId = (id: string): string => {
  const role = publicRoleDescription(id);
  return role ? engineRoleIdOverrides.get(role.id) ?? role.id.toLowerCase() : id;
};
/** Accepted local rule names; keep the versioned source catalogue unchanged. */
export const publicRoleNameAliases = (id: string): readonly string[] => ({ eviltwin: ['镜像双子'], nodashii: ['诺 - 达鲺'] } as Readonly<Record<string, readonly string[]>>)[id.replaceAll('-', '').toLowerCase()] ?? [];
