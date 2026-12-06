import data from '../interaction-rules/official.json' with {type:'json'};

export interface InteractionDescription {
  readonly id:string;
  readonly participants:readonly string[];
  readonly revision:string;
  readonly source:{readonly url:string;readonly checkedAt:string};
  readonly publicText:string;
  readonly support:'automatic'|'assisted'|'unsupported';
}
export const INTERACTION_RULES_VERSION=data.version;
export const interactionDescriptions:readonly InteractionDescription[]=Object.freeze(data.rules.map(rule=>Object.freeze({
  ...rule,support:rule.support as InteractionDescription['support'],participants:Object.freeze([...rule.participants]),source:Object.freeze({...rule.source}),
})));
export function getInteractionDescription(id:string):InteractionDescription {
  const rule=interactionDescriptions.find(rule=>rule.id===id);
  if(!rule)throw new Error('Unknown interaction rule: '+id);
  return rule;
}
