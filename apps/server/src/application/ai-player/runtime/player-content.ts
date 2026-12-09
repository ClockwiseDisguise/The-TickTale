import { createHash } from 'node:crypto';
import { parsePlayerTiming, type PlayerTiming } from './player-timing.js';
import { characterName } from '@ticktale/characters';
import { loadPersonas } from '@ticktale/content/personas';
import { loadRoleActions } from '@ticktale/content/role-actions';
import { loadRoleStrategies } from '@ticktale/content/role-strategies';
import type {AiCopySnapshot} from '@ticktale/content/role-strategies';
import { publicRoleAssetId, publicRoleDescription, publicRoleNameAliases } from '@ticktale/content/roles';
import type { PlayerContent, PublicRoleCard } from '@ticktale/llm/player';
import { loadPlayerPromptText } from '@ticktale/llm/player-content';

export async function loadRoomPlayerContent(registeredRoleIds: readonly string[]): Promise<PlayerContent> {
  const assetRoleIds = registeredRoleIds.map(publicRoleAssetId);
  const engineIds = new Map(assetRoleIds.map((id, index) => [id, registeredRoleIds[index]!]));
  const bind = (snapshot: AiCopySnapshot): AiCopySnapshot => Object.freeze({...snapshot,
    cards: Object.freeze(Object.fromEntries(Object.entries(snapshot.cards).map(([id, text]) => [engineIds.get(id) ?? id, text]))),
    pendingAiCopy: Object.freeze(snapshot.pendingAiCopy.map(id => engineIds.get(id) ?? id)),
  });
  const [prompts, strategyAssets, personas, actionAssets] = await Promise.all([
    loadPlayerPromptText(), loadRoleStrategies(assetRoleIds), loadPersonas(), loadRoleActions(assetRoleIds),
  ]);
  const strategies = bind(strategyAssets), roleActions = bind(actionAssets);
  const rulesSource = strategies.rulesSource;
  for (const cards of [personas, roleActions]) {
    if (strategies.version !== cards.version || strategies.digest !== cards.digest ||
        rulesSource.version !== cards.rulesSource.version || rulesSource.digest !== cards.rulesSource.digest) {
      throw Error('@ticktale/content/manifest.json produced inconsistent card snapshots');
    }
  }
  const registeredIds = new Set(registeredRoleIds);
  for (const id of Object.keys(strategies.cards)) {
    if (id === 'unknown') continue;
    if (!registeredIds.has(id)) throw Error('Unregistered role strategy: role-strategies/' + id + '.md');
    const role = publicRoleDescription(id);
    if (!role || ![role.name,...publicRoleNameAliases(id)].includes(characterName(id)??'')) throw Error('@ticktale/content/roles has a missing or mismatched role name for ' + id);
  }
  return Object.freeze({ prompts, strategies, personas, roleActions, rulesSource });
}

export function roomPlayerBundle(content: PlayerContent, timing: PlayerTiming) {
  const playerProtocol = content.prompts.protocolVersion;
  const promptDigest = content.prompts.digest;
  const contentDigest = content.strategies.digest;
  const rulesDigest = content.rulesSource.digest;
  const timings = Object.entries(parsePlayerTiming(timing)).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const playerBundleSha256 = createHash('sha256')
    .update(JSON.stringify([playerProtocol, promptDigest, contentDigest, rulesDigest, timings])).digest('hex');
  return { playerProtocol, promptDigest, contentDigest, rulesDigest, playerBundleSha256 };
}

/** Project public role cards while the caller retains the complete public script IDs. */
export function playerPublicRoleCards(scriptRoleIds: readonly string[]): readonly PublicRoleCard[] {
  return scriptRoleIds.flatMap(id => {
    const role = publicRoleDescription(id);
    return role ? [{ id, name: role.name, ability: role.text, category: role.category }] : [];
  });
}
