---
ontology: true
type: workflow-spec
domain: gtm-command-center
summary: How the two 1B-token grants (Alex's and Kenna's) power the GTM workflows; provider wiring, proposal queues, executors, gates, cadence, budgets
tags: [credits, workflows, attio, linkedin, seo, inbox, hermes]
status: active
discovered: 2026-09-15
verified: true
---

# Credit-powered workflows

Alex and Kenna each hold a grant of one billion tokens. This document says where those
tokens plug in, what each workflow does with them, and where a human still decides.
Provider wiring waits on one fact: which service issued the grant and whether it exposes an
API key (if it is Mistral's free plan, the numbers in the rate section apply).

## Where the tokens plug in

1. Hermes profiles. Alex's grant becomes the primary model for Hermes on Alex-Agent-Mini
   (root and fleet-control) and on the Byteport backup mini (root and katherine). Kenna's
   grant becomes the primary for her Hermes on the Victus. The existing free chain stays as
   fallback, so a 429 degrades instead of stopping.
2. The engine's writer. `gtm-command-center/src/llm.js` already speaks OpenAI, Anthropic and
   Gemini from env keys; a generic OpenAI-compatible entry (`LLM_BASE_URL`, `LLM_API_KEY`,
   `LLM_MODEL`) lets briefs, call prep and notes be written by the credited model.
3. Overnight research (prepared, PC-18). Today the night window runs on `qwen3.5:2b` through
   the PAIR fleet at one job per 120 s. A cloud route inside `executionRouting.js`, keyed the
   same way and leaving the same receipts, would let the credited model research every
   account with real depth. This is the largest quality jump available and needs a code
   change with tests, so it is prepared, not applied.

The tokens are not the bottleneck. A full pass over every account, every day, plus every
draft below, costs a few million tokens a day against a budget of about 33 million. The
binding limits are the provider's rate ceiling and how many decisions a person can make. The
design therefore batches approvals into one digest per workflow per day.

## Rate discipline (Mistral free plan numbers)

One request per second, 500,000 tokens per minute, one billion tokens per month per account.
Jobs pace at one request per second and stop cleanly on 429. Alex's and Kenna's grants are
separate accounts and must never share a key.

## The queue

Every job proposes; a person approves; an executor acts and leaves a receipt.
`~/.buzz/RESEARCH/GTM_CONSOLIDATION_20260914/QUEUES/<workflow>/` holds `proposals.jsonl`,
`decisions.jsonl`, `receipts.jsonl` and a daily `latest.md` digest.
`gtm-command-center/scripts/proposal-queue.mjs` lists, approves, rejects and holds rows.
The Hermes skill `byteport-proposal-queue` binds every job to this contract: no sends, no
CRM writes, no spend, evidence on every row.

## Workflows

| workflow | source | model work | executor after approval | cadence | tokens/day |
|---|---|---|---|---|---|
| attio (update Attio) | engine accounts, briefs, signals vs Attio companies | deterministic join (`scripts/attio-gap-report.mjs`), then the model turns gaps into field values, notes and stack-fit reasons | Hermes with the Attio MCP: update-record, create-note; never delete | daily 06:00 | ~1M |
| accounts (update accounts) | Attio companies unknown to the engine, Signal Queue, Sumble TAM list | queue research; with PC-18 the credited model writes the brief | engine night window | nightly | 2M to 15M |
| invites | approved accounts, Founder Outreach and Signal Queue lists, Kenna's sheet | connection notes in the principal's voice, one per person, with the evidence line | OpenCLI on the device where the principal's Chrome lives, under that principal's approval, capped per day | daily 07:00 | ~0.3M |
| engage (commend and engage) | prospects' recent public posts (read through the principal's session, read-only) | comment and congratulation drafts | same OpenCLI executor, capped | daily 07:30 | ~0.5M |
| seo | `byteport-hermes/knowledge/`, GSC insights from SEOmatic | article and page drafts that respect prohibited-claims.md | a PR into byteport-hermes; staging on the site stays a human step | weekly batch | ~0.3M |
| inbox (clean inbox) | byteport.com mailbox through `gog` (Alex's personal mailbox needs a `gog auth add`) | classify, draft replies, list unsubscribe candidates | `gog` applies labels and archives (reversible) and saves drafts; nothing sent | weekdays 06:45 | ~0.6M |

Also in reach with the same pattern: meeting notes into Attio notes (Granola, Notion), call
notes from the engine's call queue, a Slack digest, a weekly signal digest per principal.

## Kenna's lane

Muse keeps drafting on its own credits inside the shared sheet. Kenna's grant powers her
Hermes on the Victus: qualifying sheet rows, drafting in her voice, and later executing her
approved rows through her own OpenCLI session. Her queue is the sheet, not this directory.

## First night runbook

1. Alex names the provider and pastes the key into `~/.hermes/.env` on Alex-Agent-Mini (Kenna
   into `C:\Users\Destry\AppData\Local\hermes\.env`).
2. `scripts/wire-credit-provider.py --apply` on each Mac; the Victus is edited over the desktop
   app or by hand; each gateway answers a one-shot test.
3. `hermes cron resume` on the paused jobs; the first digests land in `QUEUES/*/latest.md`.
4. Alex approves from the digest; executors run; receipts appear.

## Gates that do not move

External sends, CRM writes and paid commitments happen only from approved decision rows.
Principal authority, device trust and network exposure are unchanged. Kenna's key never leaves
the Victus; Alex's never leaves Alex's machines.
