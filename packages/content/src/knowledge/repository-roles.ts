import sources from '../../repository/sources.json' with { type: 'json' };
import type { Purpose, RoleWikiBlock } from './types.js';

export interface RepositoryRoleSource {
  url: string;
  revisionId?: number;
  checkedAt?: string;
}

export interface RepositoryRoleArticle {
  source: RepositoryRoleSource;
  sections: Partial<Record<Purpose | 'overview', RoleWikiBlock[]>>;
}

export const repositoryRoleSources = sources as Readonly<Record<string, RepositoryRoleSource | undefined>>;

// Literal module names keep each experimental role separately loadable in both Node and the web build.
export const repositoryRoleLoaders: Readonly<Record<string, () => Promise<{ default: unknown }>>> = {
  Balloonist: () => import('../../repository/roles/Balloonist.json', { with: { type: 'json' } }),
  Noble: () => import('../../repository/roles/Noble.json', { with: { type: 'json' } }),
  Steward: () => import('../../repository/roles/Steward.json', { with: { type: 'json' } }),
  Knight: () => import('../../repository/roles/Knight.json', { with: { type: 'json' } }),
  Shugenja: () => import('../../repository/roles/Shugenja.json', { with: { type: 'json' } }),
  General: () => import('../../repository/roles/General.json', { with: { type: 'json' } }),
  Highpriestess: () => import('../../repository/roles/Highpriestess.json', { with: { type: 'json' } }),
  Nightwatchman: () => import('../../repository/roles/Nightwatchman.json', { with: { type: 'json' } }),
  Fisherman: () => import('../../repository/roles/Fisherman.json', { with: { type: 'json' } }),
  Acrobat: () => import('../../repository/roles/Acrobat.json', { with: { type: 'json' } }),
  Farmer: () => import('../../repository/roles/Farmer.json', { with: { type: 'json' } }),
  Snitch: () => import('../../repository/roles/Snitch.json', { with: { type: 'json' } }),
  Fearmonger: () => import('../../repository/roles/Fearmonger.json', { with: { type: 'json' } }),
  Xaan: () => import('../../repository/roles/Xaan.json', { with: { type: 'json' } }),
  Ojo: () => import('../../repository/roles/Ojo.json', { with: { type: 'json' } }),
  Goblin: () => import('../../repository/roles/Goblin.json', { with: { type: 'json' } }),
  King: () => import('../../repository/roles/King.json', { with: { type: 'json' } }),
  Choirboy: () => import('../../repository/roles/Choirboy.json', { with: { type: 'json' } }),
  Alsaahir: () => import('../../repository/roles/Alsaahir.json', { with: { type: 'json' } }),
  Princess: () => import('../../repository/roles/Princess.json', { with: { type: 'json' } }),
  Harpy: () => import('../../repository/roles/Harpy.json', { with: { type: 'json' } }),
  Widow: () => import('../../repository/roles/Widow.json', { with: { type: 'json' } }),
  Poppygrower: () => import('../../repository/roles/Poppygrower.json', { with: { type: 'json' } }),
  Magician: () => import('../../repository/roles/Magician.json', { with: { type: 'json' } }),
  Puzzlemaster: () => import('../../repository/roles/Puzzlemaster.json', { with: { type: 'json' } }),
  Lleech: () => import('../../repository/roles/Lleech.json', { with: { type: 'json' } }),
  Ogre: () => import('../../repository/roles/Ogre.json', { with: { type: 'json' } }),
  Bountyhunter: () => import('../../repository/roles/Bountyhunter.json', { with: { type: 'json' } }),
  Huntsman: () => import('../../repository/roles/Huntsman.json', { with: { type: 'json' } }),
  Damsel: () => import('../../repository/roles/Damsel.json', { with: { type: 'json' } }),
  Marionette: () => import('../../repository/roles/Marionette.json', { with: { type: 'json' } }),
  Plaguedoctor: () => import('../../repository/roles/Plaguedoctor.json', { with: { type: 'json' } }),
  Boffin: () => import('../../repository/roles/Boffin.json', { with: { type: 'json' } }),
  Pixie: () => import('../../repository/roles/Pixie.json', { with: { type: 'json' } }),
  Hermit: () => import('../../repository/roles/Hermit.json', { with: { type: 'json' } }),
  Lycanthrope: () => import('../../repository/roles/Lycanthrope.json', { with: { type: 'json' } }),
  Preacher: () => import('../../repository/roles/Preacher.json', { with: { type: 'json' } }),
  Cannibal: () => import('../../repository/roles/Cannibal.json', { with: { type: 'json' } }),
  Alchemist: () => import('../../repository/roles/Alchemist.json', { with: { type: 'json' } }),
  Mezepheles: () => import('../../repository/roles/Mezepheles.json', { with: { type: 'json' } }),
  Yaggababble: () => import('../../repository/roles/Yaggababble.json', { with: { type: 'json' } }),
  Villageidiot: () => import('../../repository/roles/Villageidiot.json', { with: { type: 'json' } }),
  Lordoftyphon: () => import('../../repository/roles/Lordoftyphon.json', { with: { type: 'json' } }),
  Heretic: () => import('../../repository/roles/Heretic.json', { with: { type: 'json' } }),
  Politician: () => import('../../repository/roles/Politician.json', { with: { type: 'json' } }),
  Engineer: () => import('../../repository/roles/Engineer.json', { with: { type: 'json' } }),
  Hatter: () => import('../../repository/roles/Hatter.json', { with: { type: 'json' } }),
  Kazali: () => import('../../repository/roles/Kazali.json', { with: { type: 'json' } }),
  Golem: () => import('../../repository/roles/Golem.json', { with: { type: 'json' } }),
  Banshee: () => import('../../repository/roles/Banshee.json', { with: { type: 'json' } }),
  Vizier: () => import('../../repository/roles/Vizier.json', { with: { type: 'json' } }),
  Organgrinder: () => import('../../repository/roles/Organgrinder.json', { with: { type: 'json' } }),
  Leviathan: () => import('../../repository/roles/Leviathan.json', { with: { type: 'json' } }),
  Cultleader: () => import('../../repository/roles/Cultleader.json', { with: { type: 'json' } }),
  Psychopath: () => import('../../repository/roles/Psychopath.json', { with: { type: 'json' } }),
  Boomdandy: () => import('../../repository/roles/Boomdandy.json', { with: { type: 'json' } }),
  Alhadikhia: () => import('../../repository/roles/Alhadikhia.json', { with: { type: 'json' } }),
  Legion: () => import('../../repository/roles/Legion.json', { with: { type: 'json' } }),
  Lilmonsta: () => import('../../repository/roles/Lilmonsta.json', { with: { type: 'json' } }),
  Summoner: () => import('../../repository/roles/Summoner.json', { with: { type: 'json' } }),
};

export async function loadRepositoryRoleArticle(id: string): Promise<RepositoryRoleArticle | undefined> {
  const load = repositoryRoleLoaders[id];
  if (!load) return undefined;
  return (await load()).default as RepositoryRoleArticle;
}
