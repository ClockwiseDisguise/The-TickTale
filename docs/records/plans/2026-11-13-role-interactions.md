# Existing Role Interactions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Complete usable, private, recoverable interactions for all 23 registered backend characters, including the approved Spy, Butler, Slayer and Virgin flows.

**Architecture:** Keep character policy in trusted plugins, authoritative transitions and capabilities in core/room, strict viewer-specific DTOs at the server, and typed React action cards in the existing two-panel game surface. Ship vertical slices sequentially; each slice owns its contracts and regression coverage. Never infer secret results or permissions in the browser.

**Tech Stack:** TypeScript, React 19, Zod, pnpm 10.8.1, Vitest 3, Node 24, Windows PowerShell.

**Spec:** `docs/ui/implemented-role-interactions.md` (approved). The user additionally explicitly authorizes adapting the backend Spy implementation to this design.

## Global Constraints

- Work only in `C:\Users\Black\.codex\worktrees\role-interactions\The-TickTale`, branch `codex/role-interactions`, base `7380d469fde96e51952c0520f950205ed57d7fbd`.
- Do not write, reset, stash, install, commit, or copy logging changes in `D:\WuPerson\Study\Project\ClockwiseDisguise\The-TickTale`. Only the approved design document was copied here. Do not merge or push.
- Scope is the 23 `officialCharacters` at the base commit; no additional roles or generic future skill editor.
- Preserve the dark two-panel UI, server-owned candidates, private choices, intoxication disguise, and dawn-only public night deaths. Dead Ravenkeeper may act on an authorized decision.
- Human storyteller confirms information and effects; automated mode answers the same questions. Player selections never imply actual poison/protection/death success.
- Butler unlocks per nomination after the master's first valid raise and stays unlocked for that vote. Never withdraw its counted vote based on the master's final hand.
- Spy sees secret seats only after storyteller grant AND player open, during a revocable read-only capability. Never use storyteller identity, send premature secrets, or retain a full grimoire in learn logs.
- All players may perform an identical public Slayer declaration. Only the real eligible ability has effects. Virgin triggers on nomination acceptance before debate/voting.
- Existing paginated log architecture is retained; only interaction-required metadata/rendering changes belong here. Do not implement the parallel logging redesign.
- Use meaningful regression tests with observed RED before production changes; scoped tests while iterating, relevant suites once before committing. Preserve 0/false information.

## Execution and validation

Dependencies are isolated in this worktree. Use package-local `node_modules/.bin/vitest.cmd run ...` and `tsc.cmd --noEmit`. The working pnpm entry is:

```powershell
node 'C:\Users\Black\AppData\Local\pnpm\store\v11\links\@\pnpm\10.8.1\168ace34cb661d5742131ce9bcea51377a8cc06e59a409204662c087c63dc024\node_modules\pnpm\bin\pnpm.cjs' -r --parallel --if-present test
```

The globally installed pnpm launcher hangs; do not use it. Git writes need elevated execution because linked-worktree metadata is in the shared `.git`; that is authorized, and does not change the original worktree files. Local HTTP integration tests may need elevated execution for sandbox loopback access. No new dependencies are planned.

## Task 1: Protect against demon status effects

**Spec:** Sections 4.8, 4.10, 4.14, 4.16, 4.17, 4.23; A06. Audit existing succession without rewriting already-correct behavior.

**Files:** `packages/core/src/plugin/hooks.ts`, `plugin/plugin-context.ts`, `status/status-effects.ts`, `status/effect-runtime.ts`, `engine/context.ts`, `index.ts`; `packages/characters/src/townsfolk/{monk,soldier}.ts`, `demons/pukka.ts`; focused tests under core/test and characters/test.

**Interfaces:** Introduce an explicit synchronous, side-effect-free `passive.effectImmunity(ctx, intent)` predicate for non-death harmful effects. `intent` identifies target, kind, source ability, and tags. Have the existing effect runtime enforce it at creation and when suspensions resume, without hardcoding character ids in core. Carry demon provenance from the trusted ability; verify official simulated character abilities produce no effects, while preserving the trusted core simulate() contract. Keep `EffectDraft.create` returning a stable `EffectId` even for a prevented effect (terminal ended record), so Pukka schedules deaths only for effective poison records. Use the same provenance when protection changes; prevent immunity/status oscillation.

- [x] Add real-context regressions showing healthy Soldier and a healthy Monk ward reject Pukka poison, while Poisoner poison still works. Cover impaired protectors, suspended source restoration, old poison cleanup, multiple sources and protected old-target death.
```ts
expect(statusOf(soldierPlayer).poisoned).toBe(false);
expect(statusOf(wardPlayer).poisoned).toBe(false);
expect(statusOf(poisonerTarget).poisoned).toBe(true);
```
- [x] Run the new focused tests and record the current failing assertions.
- [x] Implement the generic immunity check and plugin predicates. Keep existing death-immunity behavior, source-owned cleanup, self-poison anchors, and Pukka new/old-target order. Use `effect.state === 'active'` before recording a new future fatal poisoning; a blocked poison must never produce a later kill.
- [x] Run core and character suites/typechecks; retain existing Imp/Scarlet Woman deterministic precedence and private role-change tests. Add coverage if a concrete gap is found (not speculative changes).
- [x] Self-review and commit `fix: protect players from harmful demon status effects`.

## Task 2: Typed storyteller decisions and confirmations

**Spec:** Sections 3.1–3.4, 4.1–4.10, 4.13–4.17, 4.21–4.23, 5.1; A02–A05. Spy-specific granting and day-event confirmations are Tasks 5/6.

**Files:** core `storyteller/decision-point.ts`, context exports/testing stubs; characters `ability/ability.ts`, `validation/fake-info.ts`, relevant information/effect plugins; protocol `dto/game.ts`; server `view-mapper.ts`; web `model.ts`, `remoteAdapter.ts`, `ActionCard.tsx`, `night/PairInformationAction.tsx`, ChoiceCard currently inside `ActionCard.tsx` (extract a focused typed card if needed), related action components and CSS; storyteller/demo decision handlers and affected tests.

**Interfaces:** Extend `QuestionForm` and mapped `DecisionDto` with explicit typed forms for `information` and `confirmation`, and preserve `registerPlayer` as a real variant with `allowed` and fixed queried player. Information forms carry a shape discriminator, legal bounds/roles, fixed targets and whether editable; confirmation answers are `{ confirmed: true }`. Implement `confirmAction(ctx, preview)` in the character ability module, using a typed freeform question, so later tasks reuse the same confirm card. Keep sensitive preview on storyteller projection only. Helpers must not expose secret data in player choices.

- [x] Add tests for investigator `pairs=[]/allowNone=true`, healthy numeric/boolean confirmation, impaired Empath rejecting -1/3, fixed-target role information, legal registration alternatives, optional Mayor no-redirect, and player secrecy. UI tests click real controls; there must be no JSON input for any official character.
```ts
expect(screen.getByRole('button', { name: '没有爪牙在场' })).toBeEnabled();
expect(screen.queryByPlaceholderText(/JSON/i)).toBeNull();
expect(() => impairedEmpathQuestion.schema.parse({ type: 'number', value: 3 })).toThrow();
```
Use actual per-role info field names from plugins; adapt this illustrative assertion to that schema rather than changing payload names gratuitously.
- [x] Run each focused regression RED, then implement bounded validators and typed form mappings. Healthy information must await a storyteller confirmation; impaired information may be truthful but must have the same authorized shape. Do not silently default unanswered decisions.
- [x] Add direct-effect confirmations for Monk, Poisoner, Butler choice, Imp, Pukka new target and old-target settlement; preview includes actual impairment/protection only for storyteller. Revalidate at execution. Existing registration/succession/red-herring questions remain typed candidate-driven cards.
- [x] Update automated/scripted/test stub decision clients to understand the exact same forms, not bypass human workflow in production. Preserve existing setup recognition/bluffs behavior.
- [x] Run affected character/core/room/server mapper/protocol/web action tests and typechecks; ensure 0/false remain valid and day decisions can later reuse these cards.
- [x] Self-review and commit `feat: add typed role decisions and storyteller confirmation`.

## Task 3: Recoverable action state and character-specific feedback

**Spec:** Sections 3 and all role common-state clauses; A07–A11 and the receipt privacy part of A15. Covers passive Soldier, Saint, Baron, Drunk disguise, Scarlet Woman identity changes and first-night-only roles explicitly.

**Files:** core context/log source and night schedule observation as needed; room `game-session.ts` plus focused `role-interaction-state.ts` if needed; protocol/game, server mapper; web model/adapter/GamePanels/GameRoom/action state/clock/StaticPanels; tests at projection, adapter and component boundaries.

**Interfaces:** Add server-owned action summaries to session snapshot/DTO, with viewer-filtered `id`, night, actor, perceived/source role, state, own submitted targets and storyteller-only results. Use stable identifiers and actual scheduler progress; do not reconstruct full queue solely from the browser's observed decisions. Separate own action choices, received information and actual effects. Preserve source display role at delivery time (including simulated/Drunk knowledge), never infer old receipts from current identity. Later tasks add role-specific capabilities beside this common state, not to storyteller authority.

- [x] Write regressions where a new adapter reconnects after a choice, still shows own targets and the storyteller's queue, and other players cannot get either. Role changes must not relabel old information. Endgame all-logs replay must not place other players' learn entries in my received information.
```ts
expect(reconnected.myAction?.targets).toEqual([targetSeat]);
expect(otherPlayerSnapshot.actions).not.toContainEqual(expect.objectContaining({ targets: [targetSeat] }));
expect(oldReceipt.roleId).toBe(originalDisplayedRole);
```
- [x] Implement persisted-in-session summaries from authoritative decision/scheduler events. No database migration is required; reconnect means current live session. Never retain full grimoire information in this structure.
- [x] Add role-aware idle text for all 23 known roles and first/subsequent nights. No impossible passive wait; unknown trigger causes remain private. Dead Ravenkeeper's authorized action renders even while the public seat is still alive.
- [x] Scope drafts by decision id; revalidate candidate/permission changes, remove invalid picks with readable status, prevent duplicate submits, preserve same-decision drafts and return focus after picker. Disconnect says connection lost, not game paused; server deadlines resume on reconnect.
- [x] Run relevant snapshot/adapter/action/component tests and typechecks. Update interaction implementation notes with current coverage.
- [x] Self-review and commit `feat: recover role actions and private receipts across reconnects`.

## Task 4: Butler first-raise voting latch

**Spec:** Section 4.12 and user override in section 1; A01.

**Files:** characters `outsiders/butler.ts`; core vote metadata where needed; room `game-session.ts`/voting helper; protocol voting/self DTO; server mapper; web adapter/model/VotingPanel; characters/room/server/protocol/web tests.

**Interfaces:** Viewer-private `butlerVote: { master: number; unlocked: boolean }` or equivalent per-vote projection. Room keeps first-valid-raise history keyed by vote id. Read the player's known master choice even if impaired; no intoxication tell. A living player perceiving Butler obeys the visible gate; dead Butler follows ghost-vote rules. Server must reject forged early raises.

- [x] Add regression sequence: start vote locked; master valid raise unlocks; master lowers; Butler raises and gets counted; next vote locked. Add master dead without/with ghost consent, master late/invalid raise, Butler counted cursor, reconnect and impaired choice cases.
```ts
expect(butlerView.butlerVote?.unlocked).toBe(false);
session.setVote(masterSeat, voteId, true, false);
session.setVote(masterSeat, voteId, false, false);
expect(butlerViewAfterRefresh.butlerVote?.unlocked).toBe(true);
```
- [x] Observe RED; preserve known choice on impairment and remove final-ballot nullification. Keep generic hook infrastructure for other modifiers.
- [x] Enforce latch at server hand mutation and map only entitled master/unlock data. Do not reveal role restrictions in public snapshots.
- [x] Disable UI raise until unlock with visible explanation; lowering remains possible. Old vote ids, after-cursor raises and no-consent ghost votes stay rejected.
- [x] Run affected suites/typechecks, self-review, commit `feat: unlock Butler voting after master's first raise`.

## Task 5: Authorized Spy grimoire

**Spec:** Section 4.18 in full, A12. User specifically permits changing the backend Spy implementation.

**Files:** characters `minions/spy.ts`; core plugin/context and typed question forms as necessary; room session and manager, dedicated `grimoire-access.ts`; protocol request/game DTO; server handlers/view-mapper; web adapter/model/GameRoom/GamePanels/StaticPanels/ActionCard and focused `GrimoirePanel.tsx`; integration/privacy tests.

**Interfaces:** A dedicated revocable per-action grant with opaque id, owner seat, night and display mode `live` or `prepared`. Snapshot exposes only availability before open; authenticated `grimoire.open` obtains viewing state, `grimoire.close` collapses, and completion/revoke ends the grant. No secrets in the availability response. The dedicated player projection supplies seats after open without setting viewer/storyteller authority. Reconnect revalidates grant; ordinary spectators never get it. The night action waits until the owner clicks 查看完毕 or the storyteller explicitly ends the display; close only collapses, and automated approval must not immediately auto-finish the display.

- [x] Add real-session regressions proving no roles/statuses before grant or before open; only owner receives authorized projection; changes sync live while viewing; finish/day/death/role-change/leave/close-session revoke; stale open/replay rejected. Spy registration after death remains available independently.
```ts
expect(beforeOpen.grimoire?.players).toBeUndefined();
expect(otherSeat.grimoire).toBeUndefined();
expect(opened.grimoire?.players).toEqual(storytellerSeatProjection);
expect(playerLogs.some(entry => entry.type === 'learn' && entry.data.info?.type === 'grimoire')).toBe(false);
```
- [x] Observe RED; replace permanent full-grimoire learn with explicit authorization lifecycle. Healthy grant uses live truthful seat projection; impaired Spy gets a storyteller-prepared fake snapshot edited with seat/role/status controls, never JSON, and live updates must not overwrite that snapshot.
- [x] Reuse the left seat panel in a read-only mode with visible authorized-view state. Provide 查看魔典 only after grant, 收起/重新查看 while valid; storyteller grant/finish controls. Do not expose edit/kill/reminder-control buttons to Spy.
- [x] Cover opening/closing, revoked UI cleanup, fake snapshot stability, reconnect, private night deaths and server replay authorization. Do not cache grimoire in logs/localStorage/action history.
- [x] Run relevant integration suites/typechecks; self-review, commit `feat: authorize temporary Spy grimoire viewing`.

## Task 6: Day abilities, nomination acceptance and complete audit

**Spec:** Sections 4.19–4.23, 3, 5, 6; A09/A13/A14 and accurate public outcome rendering. Include all acceptance rows in the design, with existing tests credited where sufficient.

**Files:** core day/public-claim/nomination/voting, engine command/loop, hooks; characters Slayer/Virgin/Mayor as needed; room commands/session/manager queue; protocol game-shared/game; server handlers/mapper; web DeclarationPanel/GamePanels/VotingPanel/GameRoom/adapter/model; focused integration tests; `docs/ui/implemented-role-interactions.md`, web IMPLEMENTATION.md.

**Interfaces:** Explicit structured Slayer claim discriminator with one target and stable request identity. Public pending/result is identical for true/fake/spent/impaired/dead claimants. Use Task 2 confirmation form. Split nomination into acceptance/hooks and later ballot start, with an accepted token/state so hooks run once. Add uniform `accepting` day stage. For Slayer during debate/vote use an explicit safe engine suspension checkpoint and room timer pause/resume preserving vote threshold/cursor; do not bypass `busy` or mutate engine concurrently.

- [x] Write tests for real healthy Slayer hit/miss, Recluse registration, impaired/spent/fake/dead claims, Drunk perceived Slayer, duplicate/replayed declaration, public visibility, voting interruption/resumption, and Scarlet Woman succession before victory. Only actual living first use spends; dead bluff doesn't consume a future revived ability.
```ts
expect(publicFake.pendingDeclaration).toMatchObject({ ability: 'slayer', target: targetSeat });
expect(publicTrue.pendingDeclaration).toMatchObject({ ability: 'slayer', target: targetSeat });
expect(publicResult.text).toBe('没有发生任何事');
```
- [x] Observe RED; implement common declaration ceremony + authoritative true effect. Public error/button behavior must not identify true role/remaining use. Support safe serialized day events while voting is suspended.
- [x] Add RED Virgin tests at `nominate`, before `startVote`: first valid nomination consumed even impaired/non-town; invalid does not consume; healthy eligible executes NOMINATOR, clears old candidate/timers, no voting decisions or fake 0-vote record; normal accepted nomination proceeds to debate and hooks never fire again. Self nomination and Spy-as-town registration supported.
- [x] Implement nomination split with uniform storyteller handling. Mayor no-redirect remains explicit; dusk three-alive/no-execution preview is storyteller-only, server verdict authoritative. Preserve separate execute/enterNight and ready/startFirstNight boundaries.
- [x] Complete the 23-role acceptance matrix in the design with evidence and adjust stale implementation notes. Test normal/subsequent-night/no-action, special skills, impairment, privacy, reconnect and relevant concurrency. Fix concrete uncovered interactions within scope.
- [x] Run full tests, recursive typecheck and web production build once after fixes. Inspect the actual UI at desktop/mobile if local preview is feasible, with one batch of corrections. Retain logs as evidence and describe any actual environmental limitation precisely.
- [x] Self-review and commit `feat: complete public day abilities and role interaction audit`.

## Final review and delivery

Each task gets a read-only review of spec compliance and code quality with a saved diff package. Resolve important findings before the next task. Then one whole-branch review checks cross-task capability revocation, nomination/day concurrency, viewer leakage and all 23-role coverage. Preserve the isolated branch/worktree for the user; no main merge or push was requested.


## Completion evidence

All six tasks implemented and reviewed; final fixes at e613c73. See docs/ui/role-interactions-validation.md for versioned test counts, real browser observations, limitations and implementation rulings. Branch/worktree retained; no merge or push.
