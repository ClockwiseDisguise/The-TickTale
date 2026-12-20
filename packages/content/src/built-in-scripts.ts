import { editionRoles } from './edition-roles.js';

export const baseScriptIds = Object.keys(editionRoles);

export interface BuiltInScript {
  id: string;
  name: string;
  kind: 'base' | 'official' | 'featured';
  roles: readonly string[];
  minPlayers: number;
  maxPlayers: number;
}

const base = { kind: 'base', minPlayers: 5, maxPlayers: 15 } as const;
const teensy = { minPlayers: 5, maxPlayers: 6 };
const standard = { minPlayers: 7, maxPlayers: 15 };

/** 仅收录有完整角色表的可选剧本。角色使用与 editionRoles 相同的图鉴标识。 */
export const builtInScripts: readonly BuiltInScript[] = [
  { id: 'tb', name: '暗流涌动', roles: editionRoles.tb, ...base },
  { id: 'bmr', name: '黯月初升', roles: editionRoles.bmr, ...base },
  { id: 'snv', name: '梦殒春宵', roles: editionRoles.snv, ...base },
  {
    id: 'ngj', name: '无上愉悦', kind: 'official', ...teensy,
    roles: [
      'Clockmaker', 'Investigator', 'Empath', 'Chambermaid', 'Artist', 'Sage',
      'Drunk', 'Klutz', 'Scarletwoman', 'Baron', 'Imp',
    ],
  },
  {
    id: 'afff', name: '愚者欢宴', kind: 'featured', ...standard,
    roles: [
      'Clockmaker', 'Artist', 'Fortuneteller', 'SnakeCharmer', 'Virgin', 'Towncrier', 'Undertaker',
      'Empath', 'Noble', 'Pixie', 'Balloonist', 'Bountyhunter', 'Poppygrower',
      'Golem', 'Drunk', 'Heretic', 'Saint', 'Barber',
      'Organgrinder', 'Goblin', 'Fearmonger', 'Baron', 'Imp', 'Vortox', 'Vigormortis',
    ],
  },
  {
    id: 'hide-and-seek', name: '捉迷藏', kind: 'featured', ...standard,
    roles: [
      'Noble', 'Librarian', 'Pixie', 'Preacher', 'Towncrier', 'Oracle', 'Undertaker', 'Dreamer',
      'Seamstress', 'Artist', 'Huntsman', 'Ravenkeeper', 'Virgin',
      'Damsel', 'Drunk', 'Mutant', 'Goon', 'Godfather', 'Mezepheles', 'Poisoner', 'Cerenovus',
      'Pukka', 'Vigormortis', 'Imp', 'Ojo',
    ],
  },
  {
    id: 'over-the-river', name: 'Over the River', kind: 'featured', ...teensy,
    roles: [
      'Grandmother', 'Clockmaker', 'Innkeeper', 'SnakeCharmer', 'Professor', 'Slayer',
      'Lunatic', 'Recluse', 'Godfather', 'Spy', 'Imp',
    ],
  },
  {
    id: 'trust', name: '信任', kind: 'featured', ...standard,
    roles: [
      'Noble', 'Librarian', 'Pixie', 'General', 'Fortuneteller', 'Oracle', 'Monk', 'Seamstress',
      'Philosopher', 'Magician', 'Ravenkeeper', 'Mayor', 'Cannibal',
      'Recluse', 'Drunk', 'Politician', 'Lunatic',
      'Cerenovus', 'Baron', 'Mezepheles', 'Marionette',
      'Imp', 'Vigormortis',
    ],
  },
  {
    id: 'everyone-can-play', name: '人人皆可玩', kind: 'featured', ...standard,
    roles: [
      'Librarian', 'Clockmaker', 'Grandmother', 'Fortuneteller', 'Empath', 'Monk', 'Undertaker',
      'Gambler', 'Artist', 'Slayer', 'Fool', 'Ravenkeeper', 'Mayor',
      'Drunk', 'Recluse', 'Saint', 'Moonchild',
      'Baron', 'Poisoner', 'Assassin', 'Devilsadvocate', 'Spy', 'Scarletwoman',
      'Imp',
    ],
  },
  {
    id: 'boozling', name: '酩酊', kind: 'featured', ...standard,
    roles: [
      'Noble', 'Pixie', 'Highpriestess', 'Balloonist', 'Fortuneteller', 'Oracle', 'Savant',
      'Philosopher', 'Huntsman', 'Fisherman', 'Slayer', 'Sage', 'Cannibal',
      'Drunk', 'Mutant', 'Damsel', 'Klutz', 'Golem',
      'Baron', 'Cerenovus', 'Scarletwoman', 'Marionette',
      'Nodashii', 'Fanggu', 'Imp',
    ],
  },
  {
    id: 'uncertain-death', name: '死因未卜', kind: 'featured', ...standard,
    roles: [
      'Clockmaker', 'Grandmother', 'Librarian', 'Empath', 'Fortuneteller', 'Exorcist', 'Flowergirl',
      'Oracle', 'Undertaker', 'Artist', 'Slayer', 'Seamstress', 'Monk',
      'Lunatic', 'Mutant', 'Sweetheart', 'Recluse',
      'Godfather', 'Assassin', 'Scarletwoman', 'Marionette',
      'Nodashii', 'Pukka',
    ],
  },
  {
    id: 'old-friends', name: '旧日熟识', kind: 'featured', ...standard,
    roles: [
      'Chef', 'Librarian', 'Investigator', 'Grandmother', 'Empath', 'Oracle', 'Flowergirl', 'Monk',
      'Gambler', 'Slayer', 'Seamstress', 'Soldier', 'Ravenkeeper',
      'Drunk', 'Barber', 'Klutz', 'Recluse',
      'Poisoner', 'Godfather', 'Scarletwoman', 'Assassin',
      'Imp', 'Vortox', 'Fanggu',
    ],
  },
  {
    id: 'catfishing', name: '瓦釜雷鸣', kind: 'featured', ...standard,
    roles: [
      'Chef', 'Investigator', 'Grandmother', 'Balloonist', 'SnakeCharmer', 'Dreamer', 'Fortuneteller',
      'Gambler', 'Savant', 'Philosopher', 'Cannibal', 'Ravenkeeper',
      'Lunatic', 'Drunk', 'Recluse', 'Sweetheart', 'Mutant',
      'Godfather', 'Cerenovus', 'Pithag', 'Widow',
      'Imp', 'Vigormortis', 'Fanggu',
    ],
  },
];
