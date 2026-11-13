# Role interactions and unified journal integration plan

> Required workflow: subagent-driven-development for integration; controller owns preservation and final main merge.

Goal: merge completed role interactions into latest main and align logs without losing main journal/chat/wiki or local uncommitted work.
Spec: user authorizes merge into main and implementing necessary journal alignment; docs/ui/implemented-role-interactions.md remains role behavior authority, main:docs/Logging.md defines unified JournalEntry authority.
Architecture: retain main unified journal/schema/protocol/paging/rendering; migrate new interaction facts to typed journal events and preserve privacy. No dual legacy-log path, no new roles or chat/wiki redesign.

Global constraints: implementation only C:/Users/Black/.codex/worktrees/role-interactions/The-TickTale branch codex/role-interactions. Controller alone updates D: main checkout. Branch head066f8dc, mainfb96669, fetchedorigin/main4e93529, commonbase7380d46. Original main dirty and must be preserved. No push. Preserve seven existing interaction decisions documented in docs/ui/role-interactions-validation.md.

## Task 1: integrate branches and align journal
- [ ] Merge mainfb96669 and origin/main4e93529 into isolated feature branch, resolve semantic conflicts preserving both sets of contracts; new commits only, no history rewrite.
- [ ] Use current JournalEntry as single log source; add narrowly typed events for new Spy lifecycle and public Slayer outcome as needed. Spy actual/prepared rows never enter durable/history journal (even truth/endgame). Receipt displayRole/recipientSeat and unannounced life privacy retained. No legacy ctx.log/logEntry remnants. Journal schema categories/audiences, action causality, async temporary visibility/reveal paging preserved.
- [ ] Preserve approved roles: true/fake public Slayer equal ceremony+idempotent intentions/vote interruption; Virgin accept before hooks; Butler first-valid-raise latch; typed effect/info confirmations/read-only previews; demon harmful-effect protection; Spy scoped capability/completion/no-autoopen.
- [ ] Port role regression fixtures to new journal DTO/protocol and production recording host; do not delete assertions to mask incompatibility. Add meaningful failing tests for integration gaps before fixes, including Spy no journal secrets, public declarations, temporary owner facts, recipient isolation/history, live vote interruption/debit/consent and journal rendering.
- [ ] Preserve fetched chat/wiki changes with existing tests; no unrelated design work. Update Logging.md/IMPLEMENTATION and role audit validation to describe integrated contracts.
- [ ] Run affected focused tests then full workspace tests, recursive typechecks, web build on integrated head. Inspect failures; tests are exit0 before completion; skip optionalRedis only if configured baseline does. Report rawlogs, counts, warnings.
- [ ] Self-review and commit integration. Independent code review of integrated changes, then address concrete findings.

## Task 2: main delivery (controller)
- [ ] Recheck main/remote heads and original WIP; back up tracked/untracked content with checksums before any transition. Preserve unrelated modifications and recover original conflicting design document in local archive.
- [ ] Temporarily shelve only necessary overlapping paths (not blanket reset/stash). Fast-forward main to reviewed integrated feature head, restore WIP with semantic compatibility. Do not silently commit user's unrelated WIP.
- [ ] Test merged main plus relevant restored WIP; preserve ignored role evidence archive. Verify final ancestry/status and report commit/log alignment/uncommitted preserved. Do not remove active desktop worktree or push without request.
