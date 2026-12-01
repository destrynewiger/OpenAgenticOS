# Scoring Spec — Warm-Intro, Known-Account, Next-Action

**Author:** Claude · **Date:** 2026-06-18 · Extends `src/scoring.js` (account ICP score already exists; this adds the relationship dimension).

All scores 0–100, integer, with a stored `*_reasons` JSON array so the card can show *why* (the existing app already does this for account score — follow that pattern).

## 1. Warm-intro score (per `intro_path`)

```
warm = base_strength × hop_factor × freshness × seniority_fit
```

| Term | Definition | Range |
|---|---|---|
| `base_strength` | network_weight of the connector (or target if direct), normalized. `min(100, weight × 2)` using brain `weight` | 0–100 |
| `hop_factor` | 1.0 direct (I know target), 0.6 one-hop (I know a connector at target) | 0.6 / 1.0 |
| `freshness` | based on `last_interaction`: ≤30d → 1.0, ≤180d → 0.8, ≤1y → 0.6, older → 0.4 | 0.4–1.0 |
| `seniority_fit` | connector/target persona_level vs. ICP buyer: decision_maker 1.0, manager 0.85, end_user 0.7 | 0.7–1.0 |

Tie-breaks: prefer **direct > fewer hops > higher weight > more recent**. Store top 3 paths per target person in `intro_path`.

Worked example (from real data): you know **Kristina Gehringer @ Anysphere (weight 46)**. If Anysphere is a target account → direct path, `base=92 × 1.0 × freshness × fit`. That's a ~80+ warm score and should jump to the top of today's call list.

## 2. Known-account indicator (per account)

A simple, legible tier — this is what shows as the badge when you open an account:

| Tier | Condition | Badge |
|---|---|---|
| `customer` | `accounts.rootly_customer='yes'` OR `relationship kind=sold_to` exists | 🟢 Known customer |
| `warm` | ≥1 `intro_path` with score ≥ 60 | 🔥 Warm |
| `connected` | any `person in_network` affiliated, or any `interaction` exists | 🟡 Connected |
| `cold` | none of the above | ⚪ Cold |

Precedence top-down; first match wins. This single field reorders the whole target list by relationship reality.

## 3. Suggested next action (per account)

Deterministic decision tree (LLM only to phrase the final sentence, not to decide):

```
if known-customer            → "Re-engage via {champion}. Expansion angle: {signal}."
elif warm (intro_path≥60)    → "Ask {connector} for intro to {target}. Draft ready."
elif connected + fresh signal→ "Warm-ish: reference {interaction}; lead with {signal}."
elif strong cold signal      → "Cold but timely: {signal}. Sequence now."
else                         → "Research gap: {missing}. Enrich before outreach."
```

The action must name a **person** and a **reason**, never "do outreach". Pull champion/connector from the relationship tables, signal from `signals`, missing-data from `tasks kind=missing_data`.

## 4. Account-level relationship roll-up (feeds main ranking)

Blend the existing ICP `score` with a relationship multiplier so warm accounts rise:

```
ranked_score = icp_score × (1 + 0.5 × normalized_best_warm_intro)
```

i.e. a perfect warm path can boost an account's effective rank by up to 50%. Keep the raw `icp_score` intact (don't overwrite) — store `ranked_score` separately so cold-but-high-ICP accounts aren't buried, just out-prioritized by equally-strong warm ones.

**North-star check for every score:** does a higher number mean a *higher probability this touch books a meeting*? If not, the term is wrong.
