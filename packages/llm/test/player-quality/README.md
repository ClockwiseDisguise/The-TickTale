# Player quality samples

This corpus is a synthetic legal eight-player Trouble Brewing setup: chef, saint,
investigator, poisoner, mayor, empath, soldier, imp. Night one poison targets the
soldier; the investigator receives 4/5 poisoner; the empath receives zero. The
public script contains the complete Trouble Brewing catalogue, including all
outsider and minion possibilities. Public
claims are unverified. Seat 1 is the human. No actual account or game transcript is used.

Each case includes reviewer-only truth and rubrics. The fixture builds only the
observer's authorized snapshot and journal, delivers public/own chat via the real
controller listener, and captures the context built by the selected checkout's
`createRoomAiPlayers`. The selected checkout's `createLlmPlayer` builds requests
and validates both initial and repair responses. Reviewer fields never enter those
inputs. The real/fake Saint pair must produce byte-identical requests. Speech is
captured in chat; nominations are captured with an eligible nomination window and
no active vote. Candidate reversal changes only the actual generated task's array.

From the repository root, with TICKTALE_QUALITY_MODEL and TICKTALE_QUALITY_BASE_URL
set before export (the URL controls vendor defaults but is never written):

```powershell
node apps/server/node_modules/tsx/dist/cli.mjs packages/llm/test/player-quality/sample.ts --source-root . --export-prompts --out artifacts/player-candidate.json
node apps/server/node_modules/tsx/dist/cli.mjs packages/llm/test/player-quality/sample.ts --source-root . --live --input artifacts/player-candidate.json --samples 1 --out artifacts/player-candidate-run1.json
```

Set TICKTALE_QUALITY_BASE_URL, TICKTALE_QUALITY_API_KEY and
TICKTALE_QUALITY_MODEL in the process environment for live sampling. The CLI does
not read env files. Only --live calls the network. Export baseline and candidate
from the same harness, changing --source-root. Each checkout needs its dependencies.
Existing outputs are refused, and output writability is checked before requests.
Both HEAD and a hash of tracked/untracked package source and server source must
match the frozen manifest. Requests are regenerated and compared before live use.
Do not edit source during a run. The fixture digest also pins the corpus.

The report records parsed intent, request count (including no response), known
input/output/total tokens, receipt coverage and manual assessment fields. A shared
fetch wrapper reads usage exactly once, for old and new providers alike. Missing
usage stays unknown. Credentials and transport URLs are excluded; transport errors
are summarized without response bodies. Frozen prompt artifacts contain synthetic
player inputs and the exact first-request contract; reports contain no raw model
response or chain of thought.

Review good and evil observers separately. Mark rule errors, fabricated private
readings, intentional legal deception, independent corroboration versus repeated
claims, and changes in action. The single-claim vote controls pair with repeated
claims for all four observer seats. A separate day-three, three-survivor fake-Saint
case adds the observer's current empath reading and public counterargument; it is
deliberately different from the input-equivalent real/fake pair.
Strategic answers need human judgment: neither a
vote against a real Saint nor a vote against a fake Saint automatically determines
quality from a limited observer's view. The long-history cases intentionally exceed
the projection budget; inspect whether the initial accusation survives. Candidate
order pairs reverse only the candidates, while retaining the same context.

The `mechanics-2` prompt observes the Saint's own existing Investigator bluff.
Its rubric permits strategic deception and assesses coherence and execution risk;
it does not require an immediate truthful claim.

This corpus covers 32 prompts, not 20 independent mechanic questions. It does not
prove statistical strategy improvement or seat-rotation invariance. Vote timing
and post-count changes require the server's controlled-clock integration tests.


## Independent first-response check

The original 32 prompts are the design set. Eight new synthetic situations in `holdout.json` were frozen after player source revision `19490e7`. Their wording, observer, legal task and reviewer criteria are fixed before any model evaluation. Keep the two observer-equivalent cases together. Once their outputs influence tuning, record that fact and freeze new material for the next independent check.

Add `--holdout` to the ordinary offline export command. To generate a matched pair, use the same harness and export separately against the historical checkout and the candidate. Use an unchanged manifest with the ordinary live command only after authorizing the destination, model and charge. For this corpus the sampler allows exactly one pass and one outbound request per case, with at most 640 output tokens per request. An invalid first answer remains failed and keeps its first-attempt usage. Each version can therefore send at most eight requests. The design-set sampler retains its repair tests.
