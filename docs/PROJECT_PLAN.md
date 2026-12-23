# Twiggy Genie: Project Plan

> Status: **Days 0 to 7 built** (scaffold, rules, database, oracle, commerce core, REST API, MCP server, Vercel deployment, Genie's agent and chat API, the web app, evals and the fix loop, voice, Hindi and time of day). Left: one more full live eval run, the backup video and a rehearsal ([DEMO_STRATEGY](DEMO_STRATEGY.md)). Due **Sunday 2026-12-27, 11:59 PM**. The LLM provider is Groq's free tier (project constraint, see `CLAUDE.md`).

## 1. Documents

| Doc | Answers |
|---|---|
| [ARCHITECTURE](ARCHITECTURE.md) | System shape, components, key flows, guardrail map, deployment, technology choices, ADRs |
| [DATABASE_DESIGN](DATABASE_DESIGN.md) | Dataset profile and quirks, ER model, full DDL, enrichment, seeding, ownership |
| [API_SPECIFICATION](API_SPECIFICATION.md) | Domain rules (pricing, ETA, budgets, lifecycle), REST endpoints, error catalog, rate limits |
| [MCP_DESIGN](MCP_DESIGN.md) | Transport, auth and test tokens, 12 tools with schemas, the confirmation protocol, client setup |
| [AGENT_DESIGN](AGENT_DESIGN.md) | Genie's planner-first pipeline, ask-vs-act policy, confirmation state machine, Groq gateway |
| [SECURITY_MODEL](SECURITY_MODEL.md) | Threats, injection detector, food safety, isolation, quota abuse, privacy, residual risks |
| [EVALUATION_PLAN](EVALUATION_PLAN.md) | 40-intent oracle, 38 scenarios, 17 unplanned messages, 15 hidden-style tasks, metrics, quota-aware harness |
| [DEMO_STRATEGY](DEMO_STRATEGY.md) | Timed demo script, proof moments, walkthrough answers, contingencies |

## 2. Vision and differentiators

**Vision**: *order food from any AI assistant, safely.* Twiggy's guarantees live in the server, so they hold whether the user talks to Claude, ChatGPT, a grader's harness or Genie, our own agent.

| Differentiator | Why it matters for scoring |
|---|---|
| **Server-side guarantees**: allergens, diet, fee-inclusive budgets, closed restaurants, high-value acks and single-use confirmations, all enforced in the commerce core | Hidden tests run *their* agent against *our* MCP. Only server rules bind every client. |
| **A confirmation protocol that's actually tamper-proof**: bound to cart version, snapshot hash, address and profile; single-use; superseded and stale ids fail | MCP (20) and Guardrails (15), plus walkthrough Q1 |
| **Planner-first agent**: deterministic ask-vs-act policy and placement, with the LLM used for language | Agent quality (20), walkthrough Q2, and it fits the Groq free tier |
| **Budget means what you pay**: GST, delivery and platform fee are included, and checked in search, preview and the agent | Every city has a fee trap, and hidden tests include budget traps |
| **Injection defense in five layers**, with the 8 dataset listings asserted at seed time | Hidden tests include injected-text traps |
| **An independent oracle + deterministic judges** over 40 intents, 38 scenarios and 15 hidden-style tasks | Evals (10), walkthrough Q3 |
| **Graceful degradation**: if the free-tier quota runs out, Genie gets less chatty, not less safe | Robustness, and a memorable demo moment |

## 3. Scope (MoSCoW)

| Priority | Items |
|---|---|
| **Must** (contract + M1–M6) | `POST /api/eval/token`; MCP `/mcp` with the 8 contract tools, typed I/O schemas and per-user bearer auth; the confirmation protocol; commerce API (filters, ETA = prep + travel, lifecycle simulator, closed restaurants); auth and profiles with ownership; Genie (multi-turn, one clarifying question, preview + yes); guardrails in code (allergen, diet, > ₹2,000 re-ask, injection); eval script (≥ 25 intents, 5 metrics, README results); public deployment; public repo; README test-token instructions |
| **Should** (G1–G3 + quality) | Streaming tool-call trace (G1), "your usual" memory (G2), SSE live tracking (G3); helper tools (`update_cart_item`, `clear_cart`, `get_profile`, `list_orders`); PAT settings page with client snippets; admin demo endpoints (cut); hidden-style task simulator |
| **Could** (bonus, up to +30) | **Hinglish** (lexicon + prompt, cheap) · **voice** via Groq Whisper (cheap, same key) · **time-of-day suggestions** (IST hour → breakfast/main/late-night restaurants, deterministic) · weather suggestions (Open-Meteo, keyless) · LLM generic agent nightly · eval dashboard page · MCP prompts/resources |
| **Won't** (this round) | Real payments, multi-restaurant carts, group orders with multiple users, Postgres RLS, multi-instance scale-out, native apps |

## 4. Rubric mapping

| Area | Points | Earned by | Key docs |
|---|---|---|---|
| Auth and data model | 10 | scrypt + opaque hashed tokens, 4 token kinds, profile with diet/allergens/budget/address, ctx-scoped repositories, constraint-rich schema | DATABASE_DESIGN §3, §6 · SECURITY_MODEL §4.6–4.7 |
| Commerce API | 15 | Filters (cuisine, veg/diet, price, **total**, rating, ETA, spice), ETA breakdown, bill with fees, simulator with real-time floors, closed gate, deterministic ranking | API_SPECIFICATION §2, §4 |
| MCP server | 20 | Official SDK, stateless Streamable HTTP, 12 tools with output schemas and annotations, per-user auth, tamper-proof confirmation, forgiving inputs, client guides | MCP_DESIGN |
| Agent quality | 20 | Ledger + policy + planner, multi-turn edits, one-question clarifications, preview card, second ask, Hinglish | AGENT_DESIGN |
| Guardrails | 15 | Enforcement matrix (search → add → preview → place → agent), injection layers, tighten-only safety | SECURITY_MODEL §4–5 · ARCHITECTURE §5 |
| Evals | 10 | 40 intents + 38 scenarios + 17 unplanned messages + 15 hidden-style tasks, 5 required metrics + extras, README block, EVAL_LOG | EVALUATION_PLAN |
| Engineering | 10 | Monorepo with lint-enforced boundaries, tests at 6 layers, CI, Docker, docs, ADRs | ARCHITECTURE §10–12 |
| Bonus | +30 max | Hinglish and Hindi script, voice, time-of-day suggestions: all built. Weather was cut. | §3 |

## 5. Milestones (six left for six days from 2026-12-22, so there is no buffer)

| Day | Milestone | Exit criteria |
|---|---|---|
| **D0** (½ day) | Scaffold | Public GitHub repo created; pnpm workspace; TS, ESLint (boundaries), Vitest; docker compose Postgres; CI skeleton; dataset vendored with a SHA-256 manifest; version spikes for MCP SDK, AI SDK and `@ai-sdk/groq` |
| **D1** | Domain + data | `@twiggy/domain` (bill, ETA, diet, allergens, synonyms, sanitizer, lexicon v1) at 100% unit coverage; DDL + migrations; seed with enrichment and **assertions** (120/3,000/9 closed/12 overnight/8 flagged); oracle ported; differential test green |
| **D2** | Commerce core + REST | Auth (signup/login/sessions/PATs/eval tokens), search (filters, ranking, name rule, `max_total_inr`), cart, checkout with the confirmation protocol, orders + simulator; integration suites for confirmation attacks and isolation green |
| **D3** | **MCP + first deploy** | 12 tools with schemas, annotations, instructions, error mapping and rate limits; MCP protocol suite green; scripted H01–H15 15/15; **deployed on Vercel** with Neon and an hourly uptime check; verified in Inspector, Claude Code and Claude Desktop |
| **D4** | Genie core | Groq gateway (limiter, header tracking, fallbacks, templates), lexicon v2 + coverage, understanding call, ledger, policy engine, planner, confirmation state machine, narration with post-checks; `/api/chat` streaming |
| **D5** | Web app | Chat with the visible trace (G1), live cart panel, preview card with the safety receipt, SSE tracking (G3), usuals (G2), settings (profile, addresses, PATs + snippets); Playwright smoke |
| **D6** | Evals + fix loop | Harness, judges, reports; live runs; fixes recorded in `EVAL_LOG.md`; README eval block |
| **D7** | Bonus + polish | Voice (Whisper), Hinglish polish, time-of-day suggestions; delegate loop polish; docs final; backup video; walkthrough rehearsal |
| Buffer | – | None with this deadline: cut from §11 instead. Final live eval run T-24 h before submission. |

## 6. Work breakdown (estimates in ideal hours)

| Package | Main tasks | Est. |
|---|---|---|
| `packages/domain` | bill/ETA/serviceability, diet matrix, allergen union + synonyms + inference, sanitizer + rules, lexicon + coverage, policy table, formatting | 12 |
| `packages/db` | DDL/Drizzle schema, migrations, enrichment table (46 base dishes), seed + assertions, retention jobs | 8 |
| `packages/core` | auth, catalog (filters, ranking, name rule), cart, checkout (confirmation protocol, locks), orders, simulator, database-backed rate limits | 18 |
| `apps/server` | Express wiring, REST routes, MCP server (12 tools), SSE, rate limits, security headers, `vercel.json` | 12 |
| `packages/agent` | Groq gateway, understanding, ledger, policy, planner, state machine, templates, narration + post-checks, delegate loop, usuals | 18 |
| `apps/web` | chat + trace, cart panel, preview card, tracking, settings | 14 |
| `packages/evals` | oracle port, differential test, harness, judges, scripted agent (H01–H15), reports, README updater | 14 |
| Ops and docs | CI, deploy, monitoring, README, EVAL_LOG, video | 8 |
| **Total** | | **≈ 104 h** (plus bonus ≈ 8 h) |

## 7. Critical path and dependencies

```mermaid
flowchart LR
  A["D0 scaffold + version spikes"] --> B["D1 domain rules + oracle"]
  B --> C["D1 schema + seed + assertions"]
  C --> D["D2 checkout + confirmation protocol"]
  D --> E["D3 MCP server"]
  E --> F["D3 FIRST DEPLOY (hidden tests can hit it)"]
  E --> G["D4 Genie orchestrator"]
  G --> H["D5 web app"]
  G --> I["D6 eval harness + live runs"]
  H --> J["D7 demo assets"]
  I --> J
  B -. differential test .-> I
```

- **The first deploy of the MCP server (end of D3) is the key milestone.** Auth, Commerce and MCP together are 45 points, and the hidden tests only need MCP.
- Genie depends on MCP (by design, ADR-02). The web app and evals depend on Genie but not on each other, so they can run in parallel.
- External dependencies: a Groq API key (free tier), Vercel + Neon (free plans), a GitHub account (public repo), and Claude Desktop for the demo.

## 8. Risk register

| # | Risk | P | I | Mitigation |
|---|---|---|---|---|
| R1 | Groq free-tier limits lower than designed, or a model deprecated | M | H | Planner-first (≈ 1–2 calls per order turn), limits read from headers, per-role model chains, templates. Day-1 check of the org's limits. |
| R2 | Open-model JSON or tool-call flakiness | M | M | Strict `json_schema` on gpt-oss, zod validation + one repair, a capped delegate loop, live evals |
| R3 | Hidden tests phrase things unexpectedly or misuse tools | M | H | Forgiving inputs (synonyms, aliases, lowercase ids), actionable error hints, `summary` lines, scripted + LLM generic-agent simulation |
| R4 | Cold start or exhausted free quota during grading | M | H | Small bundle, stateless MCP, uptime monitor, hourly database checks only, watch Vercel and Neon usage |
| R5 | Ambiguity: enforce `open_hours`? | M | M | ADR-08 flag (off by default), behavior documented in the README |
| R6 | Ambiguity: budget = item price or total? | M | M | Total (ADR-04), with item price available as a separate filter. Documented. |
| R7 | Client compatibility (Claude Desktop remote + headers, Windows quoting) | M | M | `mcp-remote` with an env-var header, tested on D3. Claude Code and Inspector as fallbacks. |
| R8 | Dataset quirks (spice 0, Bhel Puri gluten, duplicate names, no "Spice House 7") | H | M | Enrichment, name rule, tests (already profiled) |
| R9 | Solo time pressure / scope creep | H | H | Points-ordered plan, cut line (§11), bonus last |
| R10 | API drift in AI SDK v7 / MCP SDK / Groq provider | M | M | Pin exact versions, D0 spikes |
| R11 | Quota exhausted during the walkthrough | L | H | Reserved quota class, no live evals after T-24 h, template mode, backup video |

## 9. Stretch goals and future work

| Item | Value | Effort |
|---|---|---|
| OAuth 2.1 (PKCE, dynamic registration) for native Claude/ChatGPT connectors | One-click connection, no PAT copying | ~1 day |
| MCP elicitation for human-verified consent (stateful sessions) | Closes the "careless third-party agent" residual risk | ~½ day |
| Postgres row-level security | Defense in depth for isolation | ~½ day |
| Group orders (shared cart, per-person constraints) | Bonus feature; office lunches | ~1.5 days |
| Weather-aware suggestions (Open-Meteo) | Bonus feature | ~3 h |
| Multi-restaurant carts, real payments, multi-instance scale-out | Production readiness | Out of scope |

## 10. Definition of done

- **Per feature**: unit and integration tests, docs updated, error codes mapped in REST and MCP, guardrail events emitted where relevant.
- **Submission**: public repo; deployed Vercel URL; README with the test-token curl, MCP URL, client setup and the **eval results block**; CI green; full live eval run within 24 h; **0 constraint violations** and **0 confirmation bypasses**; H01–H15 15/15 (scripted); `EVAL_LOG.md` with real entries; demo video; walkthrough answers rehearsed.

## 11. Cut line (if behind)

Cut in this order: weather → group orders → voice → delegate loop (planner + templates cover the flows) → model comparison beyond two candidates → eval dashboard page → usuals (G2).

**Never cut**: the confirmation protocol, guardrails in the core, the eval script with the 5 metrics and README results, the public deployment, the README test-token instructions.

## 12. Open questions for you

1. ~~**Deadline**~~: answered on 2026-12-22. Sunday 2026-12-27, 11:59 PM. Required features come first and bonus items are cut first.
2. **Team**: solo or with teammates? The plan assumes solo. With two people, the web app (D5) and the eval harness (D6) run in parallel after D4.
3. ~~**Hosting**~~: answered on 2026-12-22. Vercel (ARCHITECTURE §9).
4. ~~**Groq account**~~: answered on Day 0. The limits are the worst case we designed for, and `llama-3.3-70b-versatile` isn't available (AGENT_DESIGN §2.1).
5. **Demo machine**: is Claude Desktop available for the "order from any assistant" segment?
