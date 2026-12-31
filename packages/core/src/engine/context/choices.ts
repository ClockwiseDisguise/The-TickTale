import { collectGroupChoices } from '../../action/group-choice.js';
import { maskedGroup } from './masked-choice.js';
import type { GameState } from '../../domain/game-state.js';
import { findPlayer } from '../../domain/game-state.js';
import type { Player } from '../../domain/player.js';
import type { PlayerRef } from '../../domain/player-ref.js';
import type { Role } from '../../domain/role.js';
import { journalEventSchema, recordGameEvent } from '../../journal/index.js';
import { abilityPresent, activeAbilityBindings, isAbilitySilenced } from '../../plugin/ability-presence.js';
import { STORYTELLER_SEAT, type GrantedAbility } from '../../plugin/granted-ability.js';
import { grimoirePerceptions, parseGrimoireAnswer } from '../../plugin/grimoire.js';
import type { CharacterRegistry } from '../../plugin/plugin-registry.js';
import type {
  ChooseContext,
  ChoosePlayerOptions,
  ChoosePlayersOptions,
  ChooseRoleOptions,
  PluginContext,
} from '../../plugin/plugin-context.js';
import type { DecisionGateway } from '../../ports/decision-gateway.js';
import type { Storyteller } from '../../ports/storyteller.js';
import type {
  FreeformQuestion,
  GrimoireForm,
  GrimoireSeat,
  StorytellerAnswer,
  StorytellerQuestion,
} from '../../storyteller/decision-point.js';
import type { ContextFactoryDeps } from '../context.js';
import { redirectChoice } from '../choice-redirect.js';
import type { BoundAbility, PlayerViews } from './ability.js';
import type { ActionScope } from './actions.js';
import { createChooseContext } from './player-choice.js';
import { observePlayerChoice } from './parsing.js';
import type { RoleLifecycle } from './role-lifecycle.js';
import { EngineContextError, type ContextBuilders, type ContextRuntime } from './runtime.js';

export interface ChoiceSite {
  readonly state: GameState;
  readonly registry: CharacterRegistry;
  readonly gateway: DecisionGateway;
  readonly deps: Pick<ContextFactoryDeps, 'onPublicAnnouncement'>;
  readonly runtime: ContextRuntime;
  readonly roleLifecycle: Pick<RoleLifecycle, 'hasPendingIdentities' | 'flushIdentities'>;
  readonly bound: Pick<BoundAbility, 'plugin' | 'current' | 'isStoryteller' | 'ability' | 'interruption' | 'storytellerPolicy'>;
  readonly views: Pick<PlayerViews, 'self' | 'snapshot' | 'presentationRole' | 'extraChoice'>;
  readonly actions: Pick<ActionScope, 'nextPresentation' | 'emitTruth'>;
  readonly granted: GrantedAbility | undefined;
  readonly markWake: () => void;
  readonly decide: Storyteller['decide'];
  readonly reactionContexts: ContextBuilders;
  readonly buildContext: (player: Player) => PluginContext;
  readonly getContext: () => PluginContext;
}

export interface ChoiceSection {
  decideFor: Storyteller['decide'];
  storyteller: Storyteller;
  choose: ChooseContext;
  collectChoices: PluginContext['collectChoices'];
  chooseFor: PluginContext['chooseFor'];
  interceptInfluence: (targets: readonly PlayerRef[], deathTrigger?: boolean) => Promise<boolean>;
  observeSelection: (targets: readonly PlayerRef[]) => Promise<void>;
  intercept: (targets: readonly PlayerRef[], actor: number, kind: 'effect' | 'choice', deathTrigger?: boolean) => Promise<boolean>;
}

export function buildChoiceSection(site: ChoiceSite): ChoiceSection {
  const {
    state, registry, gateway, deps, runtime, roleLifecycle, granted, markWake, decide,
    reactionContexts, getContext,
  } = site;
  const { current, isStoryteller, ability, interruption } = site.bound;
  const { self, presentationRole, extraChoice, snapshot } = site.views;
  const { nextPresentation, emitTruth } = site.actions;
  const { seat } = self;

  let approvedChoice: { actionId: string; targets?: readonly number[]; role?: string; playerApproved?: true } | undefined;
  function decideFor<TResult>(question: FreeformQuestion<TResult>): Promise<TResult>;
  function decideFor<TQuestion extends StorytellerQuestion>(question: TQuestion): Promise<StorytellerAnswer<TQuestion>>;
  async function decideFor(question: StorytellerQuestion): Promise<unknown> {
    const presentation = nextPresentation();
    if (question.type === 'freeform' && question.form?.type === 'confirmation'
      && approvedChoice?.playerApproved && approvedChoice.actionId === presentation.actionId) {
      const approved = approvedChoice;
      const preview = question.reference && typeof question.reference === 'object' && !Array.isArray(question.reference)
        ? question.reference as Record<string, unknown> : {};
      const targets = Array.isArray(preview.targets) ? preview.targets : undefined;
      const role = typeof preview.role === 'string' ? preview.role : undefined;
      const soberPass = preview.action === 'selfDrunk' && preview.drunk === false && approved.targets?.length === 0
        && targets?.length === 1 && targets[0] === self.seat;
      if (preview.action !== 'reviewChoice' && (targets !== undefined || role !== undefined || approved.targets?.length === 0)
        && (soberPass || (targets ? targets.length === approved.targets?.length && targets.every((seat, i) => seat === approved.targets![i])
          : !approved.targets?.length))
        && role === approved.role) {
        approvedChoice = undefined;
        return question.schema.parse({ confirmed: true });
      }
    }
    const { actorSeat: _requestedActor, ...content } = question;
    const attributed = { ...content, presentation, ...(isStoryteller ? {} : { actorSeat: self.seat }), roleId: ability.role };
    if (question.type === 'freeform' && question.form?.type === 'grimoire') {
      return openGrimoireDecision(site, question.form, attributed);
    }
    const answer = await decide(attributed);
    if (granted?.allowStorytellerOverrideChoice && question.type === 'choosePlayer') approvedChoice = {
      ...(approvedChoice?.actionId === presentation.actionId ? approvedChoice : {}),
      actionId: presentation.actionId, targets: (answer as readonly PlayerRef[]).map(player => player.seat),
    };
    const choiceReview = question.type === 'freeform' && question.reference && typeof question.reference === 'object'
      && 'action' in question.reference && question.reference.action === 'reviewChoice';
    const recorded = question.type === 'freeform' && question.form?.type === 'madness' ? (answer as { execute: boolean }).execute
      : question.type === 'freeform' && question.form?.type === 'confirmation' ? choiceReview ? (answer as { confirmed: boolean }).confirmed : true
        : question.type === 'choosePlayer'
          ? (answer as readonly PlayerRef[]).map(player => player.seat)
          : question.type === 'chooseRole' ? (answer as Role).id : answer;
    emitTruth(journalEventSchema.parse({
      type: 'ruling.made', abilityKey: runtime.activeAction?.key ?? 'decision',
      role: ability.role, rule: question.type, answer: recorded,
    }), presentation);
    return answer;
  }
  const storyteller: Storyteller = {
    decide: decideFor,
  };

  const notifyChosen = async (targets: readonly PlayerRef[], chooser = { seat: self.seat, alive: current?.alive ?? true }) => {
    if (state.phase !== 'night') return;
    for (const target of targets) {
      const selected = findPlayer(state, target.seat);
      if (!selected) continue;
      for (const entry of activeAbilityBindings(state, registry, reactionContexts, {
        seat: selected.seat,
        includePlayer: player => !isAbilitySilenced(state, registry, player.seat, player.role),
      })) {
        const hook = entry.plugin.hooks.onChosen;
        if (hook) await hook(entry.buildContext(), {
          chooser, role: ability.role, mode: ability.mode,
          targets, nightNumber: state.dayNumber + 1, phase: state.phase,
        });
      }
    }
  };
  const intercept = async (targets: readonly PlayerRef[], actor: number, kind: 'effect' | 'choice', deathTrigger = false) => {
    if (!targets.length || ability.mode !== 'actual' || (!ability.active && !deathTrigger)
      || findPlayer(state, actor)?.alignment !== 'evil') return false;
    for (const binding of activeAbilityBindings(state, registry, reactionContexts)) {
      const hook = state.phase === 'night' && binding.plugin.hooks.onBeforeNightInfluence;
      if (hook && await hook(binding.buildContext(), { actor, targets, kind })) return true;
    }
    for (const seat of new Set(targets.map(p => p.seat))) {
      for (const binding of activeAbilityBindings(state, registry, reactionContexts, { seat })) {
        if (binding.plugin.hooks.onEvilInfluence) await binding.plugin.hooks.onEvilInfluence(binding.buildContext(), { actor, kind });
      }
    }
    if (!runtime.activeAction && roleLifecycle.hasPendingIdentities()) await roleLifecycle.flushIdentities();
    return false;
  };
  const resolveChoice = async (targets: readonly PlayerRef[], choice: ChoosePlayerOptions,
    chooser: PlayerRef = { seat: self.seat, alive: current?.alive ?? true }) => {
    let effective = targets;
    interruption.value = false;
    if (state.phase === 'night' && !choice.bypassRedirect && ability.mode === 'actual') {
      const sources = activeAbilityBindings(state, registry, reactionContexts).flatMap(entry => {
        const propose = entry.plugin.hooks.onRedirectChoice;
        return propose ? [{ source: entry.buildContext(), propose }] : [];
      });
      if (sources.length) effective = await redirectChoice(getContext(), targets, sources, state.journal.entries.at(-1)!.seq, choice.choicePurpose, chooser);
    }
    if (!choice.bypassRedirect) interruption.value = await intercept(effective, chooser.seat, 'choice');
    await notifyChosen(effective, chooser);
    return effective;
  };
  const allowedTargets = (candidates: readonly PlayerRef[]) => {
    const allow = site.bound.storytellerPolicy?.allowTarget;
    return allow ? candidates.filter(p => allow(ability.role, findPlayer(state, p.seat)!.role)) : candidates;
  };
  const choose: ChooseContext = isStoryteller
    ? {
        player: (async (chooseOptions: ChoosePlayerOptions & { readonly optional?: true }) => {
          const picked = await decideFor({
            type: 'choosePlayer',
            prompt: chooseOptions.prompt,
            candidates: allowedTargets(chooseOptions.candidates),
            count: chooseOptions.optional ? { min: 0, max: 1 } : { min: 1, max: 1 },
          });
          const [first] = picked;
          if (first) await observePlayerChoice(chooseOptions, [first], targets => notifyChosen(targets));
          return first;
        }) as ChooseContext['player'],
        players: (async (chooseOptions: ChoosePlayersOptions & { readonly optional?: true }) => {
          const picked = await decideFor({
            type: 'choosePlayer',
            prompt: chooseOptions.prompt,
            candidates: allowedTargets(chooseOptions.candidates),
            count: chooseOptions.minCount !== undefined ? { min: chooseOptions.minCount, max: chooseOptions.count } : chooseOptions.optional
              ? { min: 0, max: chooseOptions.count, allowedCounts: [0, chooseOptions.count] }
              : { min: chooseOptions.count, max: chooseOptions.count },
          });
          if (chooseOptions.optional && picked.length === 0) return undefined;
          await observePlayerChoice(chooseOptions, picked, targets => notifyChosen(targets));
          return picked;
        }) as ChooseContext['players'],
        role: (async (chooseOptions: ChooseRoleOptions & { readonly optional?: true }) => {
          return decideFor({
            type: 'chooseRole',
            prompt: chooseOptions.prompt,
            candidates: chooseOptions.candidates,
            ...(chooseOptions.optional ? { optional: true } : {}),
          });
        }) as ChooseContext['role'],
      }
    : createChooseContext(
        { ...self, role: presentationRole }, gateway, () => runtime.nextPlayerChoiceId(self.seat),
        (choiceKind, selection, presentation, choicePresentation) => {
          markWake();
          const choice = { chooserSeat: self.seat, displayRole: presentationRole, choiceKind, ...extraChoice, ...choicePresentation };
          recordGameEvent(state, {
            audience: { kind: 'seat', seat: self.seat },
            actorSeat: self.seat,
            ...(presentation ? { actionId: presentation.actionId, presentation } : {}),
            event: selection
              ? { type: 'choice.made', ...choice, selection }
              : { type: 'choice.passed', ...choice },
          });
        },
        resolveChoice,
        granted?.allowStorytellerOverrideChoice ? { playerOnly: true } : extraChoice, nextPresentation,
        granted?.allowStorytellerOverrideChoice ? async (question, selected) => {
          if (!ability.active) throw new EngineContextError('choice ability is no longer active');
          const targets = question.type === 'choosePlayer' ? (selected as readonly PlayerRef[]).map(player => player.seat) : undefined;
          const role = question.type === 'chooseRole' ? (selected as Role | undefined)?.id : undefined;
          const previous = approvedChoice?.actionId === question.presentation?.actionId ? approvedChoice : undefined;
          const displayTargets = question.type === 'choosePlayer' ? targets : previous?.targets;
          const displayRole = question.type === 'chooseRole' ? role : previous?.role;
          const answer = await decideFor({ type: 'freeform', form: { type: 'confirmation' },
            prompt: '请确认玩家的选择，或让玩家重新进行选择。',
            reference: { action: 'reviewChoice', ...(displayTargets ? { targets: displayTargets } : {}), ...(displayRole ? { role: displayRole } : {}),
              ...(question.presentation ? { choice: { actionId: question.presentation.actionId, stepIndex: question.presentation.stepIndex } } : {}) },
            schema: { parse(value: unknown) {
              if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 1
                || typeof (value as { confirmed?: unknown }).confirmed !== 'boolean') throw new EngineContextError('choice review requires { confirmed: boolean }');
              return { confirmed: (value as { confirmed: boolean }).confirmed };
            } },
          });
          if (!ability.active) throw new EngineContextError('choice ability is no longer active');
          if (answer.confirmed && question.presentation) approvedChoice = {
            ...previous, actionId: question.presentation.actionId, playerApproved: true,
            ...(question.type === 'choosePlayer' ? { targets } : { role }),
          };
          return answer.confirmed;
       } : undefined,
        () => getContext().interactions,
        granted?.hiddenFromOwner === true,
        () => getContext().publiclyAlive,
        !!granted?.maskedBy,
        candidates => {
          for (const id of state.fabled ?? []) candidates = registry.get(id)?.tableRules?.choices?.(getContext(), candidates) ?? candidates;
          return candidates;
        },
      );
  const collectChoices: PluginContext['collectChoices'] = async request => {
    const policy = granted?.maskedBy && registry.get(granted.maskedBy)?.maskGrants;
    const mask = policy ? maskedGroup(request, ability.role, policy) : undefined;
    const choices = await collectGroupChoices(mask?.anonymous ?? request, {
      gateway, nextId: () => runtime.nextDecisionId(), nextPresentation, publishOptionLabels: !!mask,
      ...(extraChoice.grantedByOther ? { concealSeat: seat } : {}),
      validSeat: seat => seat === STORYTELLER_SEAT || !!findPlayer(state, seat),
      resolved: (seat, value, groupId, optionLabel) => {
        const event = { type: 'group-choice.resolved' as const, groupId, seat, visibility: request.visibility,
          ...(optionLabel ? { optionLabel } : {}),
          ...(value !== undefined ? { value } : {}) };
        // Associate private answers with their invocation, preserving each seat's audience.
        const entry = recordGameEvent(state, {
          ...(request.visibility === 'sealed' && runtime.activeAction ? { actionId: runtime.activeAction.id } : {}),
          audience: request.visibility === 'public' ? { kind: 'public' }
            : seat === 0 ? { kind: 'truth' } : { kind: 'seat', seat }, event: journalEventSchema.parse(event) });
        if (request.visibility === 'public') deps.onPublicAnnouncement?.(entry);
      },
    });
    return mask ? new Map([...choices].map(([actor, value]) => [actor, mask.restore(actor, value) ?? value])) : choices;
  };
  const chooseFor: PluginContext['chooseFor'] = target => {
    const player = findPlayer(state, target.seat);
    if (!player) throw new EngineContextError('unknown choice actor');
    // The granted ability is not the chooser's identity. Preserve only their delivered identity.
    const identityReceipt = [...state.journal.entries].reverse().find(entry => entry.seq >= (state.seatEntrySeq?.[player.seat] ?? 0)
      && entry.event.type === 'information.received'
      && entry.event.recipientSeat === player.seat && entry.event.actualMessage.type === 'identity');
    const displayRole = player.seat === self.seat ? presentationRole : identityReceipt?.event.type === 'information.received' && identityReceipt.event.actualMessage.type === 'identity'
      ? identityReceipt.event.actualMessage.role : 'unknown';
    return createChooseContext({ ...snapshot(player), role: displayRole }, gateway, () => runtime.nextPlayerChoiceId(player.seat), (choiceKind, selection, presentation, choicePresentation) => {
      recordGameEvent(state, { audience: { kind: 'seat', seat: player.seat }, actorSeat: player.seat,
        ...(presentation ? { actionId: presentation.actionId, presentation } : {}), event: selection
        ? { type: 'choice.made', chooserSeat: player.seat, displayRole, choiceKind, selection, ...choicePresentation, ...(player.seat !== self.seat ? { grantedByOther: true } : {}) }
        : { type: 'choice.passed', chooserSeat: player.seat, displayRole, choiceKind, ...choicePresentation, ...(player.seat !== self.seat ? { grantedByOther: true } : {}) } });
    }, async (targets, options) => {
      if (options.onChosenWhen) return resolveChoice(targets, options, { seat: player.seat, alive: player.alive });
      return targets;
    }, player.seat !== self.seat ? { grantedByOther: true } : {}, nextPresentation, undefined,
      () => getContext().interactions, granted?.hiddenFromOwner === true, () => getContext().publiclyAlive, !!granted?.maskedBy);
  };
  const interceptInfluence = (targets: readonly PlayerRef[], deathTrigger?: boolean) => intercept(targets, self.seat, 'effect', deathTrigger);
  const observeSelection = (targets: readonly PlayerRef[]) => notifyChosen(targets);

  return { decideFor, storyteller, choose, collectChoices, chooseFor, interceptInfluence, observeSelection, intercept };
}

function openGrimoireDecision(
  site: ChoiceSite, requestedForm: GrimoireForm, attributed: object,
): Promise<unknown> {
  const { gateway, registry, state, runtime, buildContext, getContext } = site;
  const { plugin, ability } = site.bound;
  const { self } = site.views;
  const perceptionRoles = grimoirePerceptions(registry, requestedForm.roles);
  const form = { ...requestedForm, perceptionRoles, perceivedRoles: [...new Set(Object.values(perceptionRoles).flat())] };
  const valid = () => plugin.grimoire?.access === true && ability.active && ability.mode === 'actual';
  return gateway.open({ kind: 'storyteller', id: runtime.nextDecisionId(),
    question: { ...attributed, form },
    parse: answer => parseGrimoireAnswer(form, answer),
    grimoireCapability: { valid, project: rows => {
      if (!valid()) return undefined;
      let projected: readonly GrimoireSeat[] = structuredClone(rows);
      for (const owner of state.players) {
        const project = registry.get(owner.role)?.grimoire?.project;
        if (!project || !abilityPresent(state, registry, owner)) continue;
        const context = buildContext(owner);
        const next = project({ self: context.self, players: context.players, state: context.state, ability: context.ability }, { observer: self.seat, players: projected });
        if (!next) return undefined;
        projected = structuredClone(next);
      }
      return getContext().interactions.projectGrimoire({ observer: self.seat, abilityRole: ability.role, players: projected });
    }},
  });
}
