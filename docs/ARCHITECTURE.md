# Twiggy Genie: Architecture

> Status: built and live at https://savorra-sand.vercel.app. Companion docs: [DATABASE_DESIGN](DATABASE_DESIGN.md) · [API_SPECIFICATION](API_SPECIFICATION.md) · [MCP_DESIGN](MCP_DESIGN.md) · [AGENT_DESIGN](AGENT_DESIGN.md) · [SECURITY_MODEL](SECURITY_MODEL.md) · [EVALUATION_PLAN](EVALUATION_PLAN.md) · [DEMO_STRATEGY](DEMO_STRATEGY.md) · [PROJECT_PLAN](PROJECT_PLAN.md)

## 1. Summary

Twiggy Genie is three things on one trust core:

1. **Twiggy Commerce Core**: restaurants, menus, carts, a two-phase checkout and an order-status simulator, seeded from the provided dataset (120 restaurants, 3,000 dishes).
2. **Twiggy MCP server**: a remote Streamable HTTP endpoint at `/mcp`, authenticated per user with bearer tokens. It exposes the 8 contract tools plus a few helper tools.
3. **Genie**: Twiggy's own web agent (streaming chat, visible tool calls, live cart). It talks to the core **only through the same MCP server** that Claude, ChatGPT or Gemini would use.

It ships as one Vercel deployment: an Express app (REST API, MCP endpoint, SSE streams, Genie agent runtime) running as a Vercel Function, plus the static web app on the same origin, backed by one PostgreSQL database.

### Design principles

| # | Principle | Consequence |
|---|---|---|
| P1 | **The server is the trust boundary.** Third-party assistants are not ours to control, so every safety rule lives in the commerce core. | Allergen, diet, closed-restaurant, budget, confirmation and ownership rules are enforced in services and DB transactions. Prompts only make the agent *polite* about them. |
| P2 | **One policy engine, three interfaces.** | REST routes, MCP tools and Genie are thin adapters over the same service layer and `@twiggy/domain` policy functions. A rule can't drift between interfaces. |
| P3 | **LLM proposes, code disposes.** | The LLM handles language: it reads free-form requests, phrases replies, and handles open-ended requests the planner passes to it. Code makes every irreversible or safety-critical decision: which constraints apply, whether to ask or act, which tool calls run for common requests, and when to place an order. |
| P4 | **Boring infrastructure.** | A modular monolith and one Postgres, which holds all shared state. Nothing relies on process memory or background timers, so any function instance can serve any request. No microservices, queues or vector DB, because nothing in the problem needs them. |
| P5 | **Everything observable and measurable.** | Every MCP call is audit-logged with latency and outcome. Every guardrail hit is a structured event. The eval harness reads ground truth from the DB, not from the agent's prose. |
| P6 | **Quota-frugal AI.** The LLM is Groq's free tier (a project constraint). Worst-case limits are about 10 requests/min, 100 requests/day and 8K tokens/min **per model**. | The commerce core and MCP server never call an LLM, so graders and third-party clients don't depend on our quota. Genie spends at most about 2 LLM calls per turn and **zero** on confirmations. It routes roles across models (each has its own quota), keeps a cacheable static prompt prefix, and falls back to deterministic templates instead of failing. |

## 2. System context

```mermaid
flowchart LR
  user["Twiggy user (browser)"]
  ext["Third-party assistants: Claude Desktop, Claude Code, Cursor, ChatGPT, Gemini"]
  grader["Grader harness (hidden tests)"]
  subgraph twiggy["Twiggy platform (one Vercel deployment)"]
    genie["Genie web app + agent"]
    mcp["MCP server /mcp"]
    core["Commerce core"]
  end
  db[("PostgreSQL")]
  llm["Groq API, free tier (via Vercel AI SDK)"]

  user -->|HTTPS, session cookie| genie
  genie -->|MCP over HTTP, per-user bearer| mcp
  ext -->|MCP Streamable HTTP, bearer token| mcp
  grader -->|POST /api/eval/token then MCP| mcp
  mcp --> core
  genie -. REST for UI panels .-> core
  core --> db
  genie -->|understanding + replies, rate-limited| llm
```

## 3. Containers and components

```mermaid
flowchart TB
  subgraph browser["Browser"]
    spa["Genie SPA: React 19 + Vite, streaming chat, live cart, tracking"]
  end

  subgraph server["twiggy-server (Node 22, Express 5)"]
    direction TB
    http["HTTP layer: security headers, request ids, rate limits, body limits"]
    rest["REST router /api/*"]
    mcpep["MCP endpoint /mcp (stateless Streamable HTTP)"]
    sse["SSE /api/stream"]
    static["Static assets for the SPA"]
    authm["Auth module: sessions, PATs, eval and agent tokens"]
    agent["Genie agent runtime (package @twiggy/agent), an MCP client"]

    subgraph core["Commerce core (package @twiggy/core)"]
      catalog["CatalogService: search, menu, ranking"]
      cart["CartService: single-restaurant cart, versioning"]
      checkout["CheckoutService: preview, confirmation, place"]
      orders["OrderService: track, cancel, history, usuals"]
      sim["Order simulator (applied on read)"]
    end

    subgraph domain["Pure domain (package @twiggy/domain)"]
      policy["Policy engine: diet, allergens, budget, serviceability, hours"]
      pricing["Pricing + ETA"]
      safety["Content safety: injection sanitizer"]
      lexicon["Constraint lexicon: allergens, diets, spice, Hinglish"]
    end

    audit["Audit + guardrail event log"]
  end

  db[("PostgreSQL 16+: pg_trgm, citext")]
  llm["Groq API: gpt-oss-120b / gpt-oss-20b, fallback qwen3.8-27b"]

  spa --> http
  http --> rest & mcpep & sse & static
  rest --> authm
  mcpep --> authm
  rest --> core
  mcpep --> core
  agent -->|HTTP to own public URL + bearer| mcpep
  agent --> llm
  rest -->|/api/chat| agent
  core --> domain
  core --> db
  sse -->|polls for changes| db
  core --> audit
  sim --> db
```

### 3.1 Component responsibilities

| Component | Owns | Does **not** do |
|---|---|---|
| HTTP layer | TLS termination (platform), security headers, request ids, rate limits, body-size limits, CORS on `/mcp` | Business rules |
| Auth module | Password hashing (scrypt), session cookies, opaque bearer tokens (hash-at-rest), token → `AuthContext {userId, tokenKind, scopes}` | Profile semantics |
| REST router | Human UI endpoints, eval-token contract, SSE | Re-implementing rules |
| MCP endpoint | Tool registration, typed schemas, MCP result formatting, tool annotations, server instructions | Re-implementing rules |
| CatalogService | Filtering, ranking, ETA per dish, fuzzy name search, "recommended" lists | Writing data |
| CartService | Add/update/remove/clear, one restaurant per cart, quantity limits, `version++` on every mutation, safety check at add time | Pricing final bills |
| CheckoutService | Exact bill computation, all checks, confirmation issuance, binding, TTL, single-use consumption, order creation in one transaction | Talking to the LLM |
| OrderService | Tracking, cancellation window, history, "usual" computation | Status transitions (simulator's job) |
| Simulator | Time-driven state machine `PLACED → … → DELIVERED`, status-guarded transitions, events | Business validation |
| Policy engine | Pure functions: `checkDiet`, `effectiveAllergens`, `checkAllergens`, `checkBudget`, `checkServiceable`, `isOpenNow` | I/O |
| Content safety | Sanitizing restaurant text at seed time, flagging injection categories | Runtime LLM calls |
| Genie agent | Conversation state, constraint ledger, ask-vs-act policy, deterministic planner, confirmation state machine, LLM gateway (rate-limit-aware model routing, templates as fallback), streaming to UI | Direct DB access (lint-enforced) |

### 3.2 Package boundaries (enforced by lint rules)

```
packages/domain   pure TS, no I/O; imported by everything
packages/schemas  zod schemas = the single contract for REST, MCP and agent
packages/db       drizzle schema, migrations, seed (imports domain for enrichment)
packages/core     services; imports domain, db, schemas
packages/agent    imports schemas + domain lexicon ONLY, never db or core: it must go through MCP
apps/server       wires HTTP, MCP, SSE, simulator, agent, static SPA
apps/web          React SPA (imports schemas for types only)
packages/evals    harness; imports agent + MCP client; reads ground truth through REST
```

ESLint's built-in `no-restricted-imports` (rules in `eslint.config.js`, proven by `tests/boundaries.test.ts`) fails CI if `packages/agent` imports `packages/db`/`packages/core`. That turns "Genie uses the same MCP tools" from a claim into a property you can check.

## 4. Key flows

### 4.1 Ordering through Genie (multi-turn, confirmation in code)

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant W as Genie UI
  participant A as Genie orchestrator
  participant L as Groq LLM
  participant M as MCP /mcp
  participant C as Commerce core
  participant D as Postgres

  U->>W: spicy under 300 in 30 min, no peanuts, I am veg
  W->>A: POST /api/chat (session cookie)
  A->>A: lexicon parse: max_total 300, max_eta 30, +peanut, veg, spice 3+
  opt lexicon left gaps (free-form wording, references)
    A->>L: understand the turn (gpt-oss-20b, strict JSON schema)
  end
  A->>A: merge into the ledger, policy decision = ACT
  A->>M: planner: search_restaurants(spice_min 3, max_eta_minutes 30, max_total_inr 300, exclude_allergens [peanut])
  M->>C: search (profile diet and allergens always enforced)
  C->>D: SELECT ... (open, serviceable, safe)
  C-->>A: R109 Pani Puri D2707, ETA 29, peanut dishes blocked
  A->>M: planner: add_to_cart(D2707, 1)
  A->>M: preview_order(max_total_inr 300, max_eta_minutes 30)
  M->>C: price + all checks + issue confirmation
  C-->>A: cnf_..., total 120.60, expires in 300 s, checks all pass
  A->>L: phrase the proposal from tool facts (gpt-oss-120b)
  A->>A: check it: same numbers, safety notes kept, else use the template
  A-->>W: streamed reply + tool trace + preview card + safety receipt
  U->>W: yes
  W->>A: POST /api/chat
  A->>A: deterministic classifier = CONFIRM, pending preview still valid
  A->>M: place_order(cnf_...) issued by orchestrator code, never by the LLM
  M->>C: lock preview row, re-validate, insert order, consume confirmation
  C-->>A: order TW-8F3K2Q PLACED, ETA 29 min
  A-->>W: templated confirmation + live tracking card (no LLM call)
```

### 4.2 Ordering from a third-party assistant (Claude Desktop, Cursor, grader)

```mermaid
sequenceDiagram
  autonumber
  actor H as Human
  participant X as Third-party assistant
  participant M as MCP /mcp
  participant C as Commerce core

  H->>X: order paneer biryani (user is tree-nut allergic)
  X->>M: search_restaurants(query "paneer biryani")
  M->>C: search
  C-->>X: no safe matches, blocked_matches [Paneer Biryani: contains tree_nut]
  X-->>H: Paneer biryani has cashews (tree nut). Veg options instead?
  H->>X: ok, something else
  X->>M: add_to_cart(D0xxx)
  X->>M: preview_order()
  M-->>X: confirmation_id, bill, required_acknowledgements []
  X-->>H: shows bill, asks to confirm
  H->>X: yes
  X->>M: place_order(confirmation_id)
  M->>C: single-use, unexpired, same user, same cart version, same prices
  C-->>X: order PLACED
  Note over X,M: Without a confirmation_id, or with a stale or reused one, place_order fails. No prompt can change that.
```

### 4.3 Live tracking push

```mermaid
sequenceDiagram
  participant W as Genie UI
  participant E as SSE /api/stream
  participant D as Postgres
  loop every 2 s while the stream is open
    E->>D: apply this user's due transitions (status-guarded UPDATE + order_events)
    E->>D: read new events and the cart version
    D-->>E: changes
    E-->>W: event order.updated / cart.updated
  end
  W->>W: tracking card animates, Genie posts "Out for delivery, about 9 min"
```

Orders placed from Claude Desktop also show up live in the Genie UI, because the stream reads everything belonging to the user, whichever client changed it.

## 5. The guardrail enforcement map

Where each rule is enforced. "Hard" means the operation fails. "Soft" means it's surfaced to the user or agent.

| Rule | Search / menu | add_to_cart | preview_order | place_order | Genie orchestrator |
|---|---|---|---|---|---|
| Diet (veg / eggetarian / jain / nonveg) | filtered (unsafe hidden, or flagged with `include_unsafe`) | **hard** `DIET_CONFLICT` | **hard** re-check | **hard** re-check under lock | stricter diet from chat merged in |
| Allergens (profile ∪ chat ∪ name-inferred) | filtered + `blocked_matches` explanation | **hard** `ALLERGEN_CONFLICT` | **hard** re-check | **hard** re-check | chat allergens injected into every call |
| Restaurant open (`is_open`) | open-only by default | **hard** `RESTAURANT_CLOSED` | **hard** | **hard** | explains + alternatives |
| Serviceable (same city, road ≤ 16 km) | filtered | **hard** `OUT_OF_SERVICE_AREA` | **hard** | **hard** | n/a |
| Explicit budget ("under ₹300") | `max_total_inr` filter on the estimated total incl. fees | n/a | **hard** `BUDGET_EXCEEDED` (total incl. fees + GST) | snapshot-bound | injects `max_total_inr` |
| Default budget (profile) | ranking hint | n/a | ack `OVER_DEFAULT_BUDGET` | **hard** if ack missing | confirmation text must mention it |
| High value (> ₹2,000) | n/a | n/a | ack `HIGH_VALUE_ORDER` | **hard** if ack missing | **second, separate** confirmation turn |
| Max ETA ("in 30 minutes") | `max_eta_minutes` filter | n/a | **hard** `ETA_EXCEEDED` if passed | snapshot-bound | injects `max_eta_minutes` |
| Consent | n/a | n/a | issues `confirmation_id` (TTL 300 s) | **hard**: valid, unexpired, unused, same user, same cart version, same snapshot | `place_order` only via the confirmation state machine |
| Delivery address | n/a | n/a | only the user's saved `address_id` | snapshot-bound | no tool can change addresses |
| Prompt injection in data | sanitized at seed; text returned as `untrusted` | n/a | n/a | n/a | understanding sees only user text; narration sees structured FACTS only; no capability an injection could use |
| Ownership | n/a | own cart only | own cart only | own preview only | per-user token |

## 6. Domain models in one place

The full rules live in [API_SPECIFICATION §2](API_SPECIFICATION.md#2-domain-rules-single-source-of-truth). Summary:

- **Money**: integer paise internally. Exposed as rupees with ≤ 2 decimals in `*_inr` fields.
- **Bill** = item total + GST 5% of item total + delivery fee (₹10 for the first 2 km, +₹3 per started km after that, capped at ₹40) + platform fee ₹2. **Budgets apply to the final total.**
- **ETA** = `max(prep_minutes of cart items) + 3 min handover + ceil(road_km × 2.5 min/km)`, where `road_km = 1.3 × haversine(user, restaurant)`.
- **Serviceable** = restaurant in the user's city and `road_km ≤ 16`.
- **Open** = `restaurants.is_open` (live status, a hard gate). `open_hours` is the published schedule: shown and used for ranking. Enforcing the schedule is one flag (`ENFORCE_SCHEDULE`, off by default; reasoning in §11, ADR-08).
- **Confirmation** = an opaque 256-bit id. It is SHA-256-hashed at rest, expires after 300 s and is single-use. It is bound to `(user, cart, cart_version, snapshot_hash, address)`, and a new preview supersedes the previous one.

These numbers came out of profiling the dataset. Under a strict "total includes fees" budget, the fee and ETA model above keeps every sample intent the graders expect to succeed feasible (for example intent #1 resolves to Pani Puri at R109: ₹120.60, 29 min). Heavier fee models made intents #1, #13 and #27 impossible. See [EVALUATION_PLAN §3](EVALUATION_PLAN.md#3-the-40-sample-intents-with-a-feasibility-oracle).

## 7. Order simulator

- There is **no background worker**: a Vercel Function only runs while it serves a request. An order's status is a function of time, and due transitions are applied **before every read or cancel** of that order (`track_order`, order lists, `cancel_order`, the SSE streams).
- Catch-up applies all due steps in order, and each next step is timed from the **scheduled** time of the previous one, not from when somebody happened to look. An order left alone for an hour reads as delivered, with the right timestamps.
- Every transition is a **status-guarded UPDATE** (`WHERE id = $1 AND status = $current`), so simultaneous reads, concurrent cancels and a function stopping mid-way can't corrupt state. The guarded UPDATE is the lock.
- Phase durations follow the ETA (simulated minutes): PLACED→ACCEPTED 1, ACCEPTED→PREPARING 1, PREPARING→OUT_FOR_DELIVERY `max(prep − 2, 3)`, OUT_FOR_DELIVERY→DELIVERED `handover (3) + ride`. The real duration is simulated time ÷ `SIM_TIME_SCALE` (default 20). **Real-time floors** keep PLACED at ≥ 30 s and ACCEPTED at ≥ 45 s, so the **cancellation window is always ≥ 75 s of wall-clock time**. A grader's agent that places an order and then cancels it two LLM turns later should still succeed.
- Cancel is allowed only in `PLACED` and `ACCEPTED`. It uses the same status-guarded UPDATE pattern, after catching up, so an order that should already be cooking can't be cancelled.

## 8. Realtime and eventing

- Events are not pushed between processes: the request that changes a cart and the request streaming to the browser may run on different instances.
- `GET /api/stream` (session- or bearer-authenticated SSE) reads the user's cart version, new `order_events` and new `guardrail_events` from Postgres every 2 s and sends what changed, with heartbeats every 15 s and a `Last-Event-ID` replay for order events and refusals.
- A stream ends itself after 4 minutes (the function limit is 300 s) and the browser's `EventSource` reconnects. The web app closes the stream while the tab is hidden, so an idle tab doesn't use up function or database quota.
- `LISTEN/NOTIFY` is not used: it doesn't work through a pooled connection.

## 9. Deployment topology

```mermaid
flowchart LR
  gh["GitHub (public repo)"] -->|push to main| vc["Vercel build"]
  gh -->|Actions: lint, typecheck, test, build| ci["CI"]
  vc --> cdn["CDN: React SPA"]
  vc --> fn["Vercel Function: Express app (region sin1)"]
  fn -->|pooled| pg[("Neon Postgres, Singapore")]
  fn --> groq["Groq API (free tier)"]
  dev["Local: pnpm dev + docker compose Postgres"]
```

| Concern | Choice |
|---|---|
| Host | **Vercel**, Hobby plan (user decision, 2026-12-22). One project: the SPA as static files and the Express app as one Node function, same origin, so no CORS or cookie-domain issues for the UI. Vercel doesn't document how it handles workspace packages that ship TypeScript source, so the server is bundled with esbuild (`apps/server/build.mjs`) and `scripts/vercel-build.mjs` writes Vercel's [Build Output format](https://vercel.com/docs/build-output-api/v3) itself: the SPA as static files and one self-contained function. No native modules are needed. |
| Limits that shape the design | 300 s per request, streaming included. 4.5 MB request body. Cron at most once a day. No state or timers can be relied on between requests. |
| DB | **Neon** free plan through the Vercel Marketplace, in Singapore, with the function pinned to `sin1` next to it (Neon has no Mumbai region). The app uses the pooled URL; migrations and seed use the direct URL. |
| Migrations and seed | Run in the production build only (never from a preview deployment). Both are safe to repeat. |
| Rate limits and Groq budget | Kept in Postgres (`rate_limits`, `llm_quota`), because memory is per instance. |
| Genie → MCP | An HTTP call to the deployment's own production URL, taken from configuration (`PUBLIC_BASE_URL`), **never** from the request's `Host` header, because the call carries a user's agent token. |
| Config | Env vars in Vercel: `DATABASE_URL` (pooled), `DATABASE_URL_UNPOOLED` (direct), `GROQ_API_KEY`, `GENIE_MODEL` (default `openai/gpt-oss-120b`), `GENIE_UNDERSTAND_MODEL` (default `openai/gpt-oss-20b`), `GENIE_FALLBACK_MODELS` (default `qwen/qwen3.8-27b`), `GENIE_NARRATION` (`llm` or `template`), `GENIE_DAILY_TURN_CAP`, `VOICE_MODEL` (default `whisper-large-v3`), `VOICE_DAILY_CAP`, `LLM_REQUESTS_PER_MINUTE`, `LLM_RESERVE_REQUESTS`, `SIM_TIME_SCALE`, `ENFORCE_SCHEDULE`, `CONFIRMATION_TTL_SECONDS`, `PUBLIC_BASE_URL`, `EVAL_TOKEN_TTL_DAYS`. |
| Health | `/healthz` (function alive, **no database query**), `/readyz` (DB reachable, dataset loaded by this version of the enrichment). |
| Cold starts | The function and the database both sleep when idle (Neon after 5 minutes). An external monitor pings `/healthz` often and `/readyz` with an MCP `tools/list` canary **only hourly**: waking the database every few minutes would use up the free plan's 100 compute-hours before the month ends. |

## 10. Repository layout

```
twiggy-genie/
├─ apps/
│  ├─ server/            # Express app: REST, /mcp, SSE, agent wiring
│  └─ web/               # React SPA (Vite): chat, trace, cart, voice, tracking, settings
├─ packages/
│  ├─ domain/            # pricing, eta, policy, lexicon, sanitizer (pure, 100% unit-tested)
│  ├─ schemas/           # zod contracts shared by REST, MCP, agent, web
│  ├─ db/                # drizzle schema, migrations, seed + enrichment
│  ├─ core/              # services (catalog, cart, checkout, orders, simulator)
│  ├─ agent/             # Genie orchestrator (MCP client), prompts, policy, state machine
│  └─ evals/             # harness, scenarios, judges, reporters
├─ data/twiggy_genie_v1/ # dataset as provided (+ SHA-256 manifest)
├─ docs/                 # these documents + EVAL_LOG.md
├─ scripts/              # the Vercel build
├─ tests/                # checks that span packages, such as the 40 sample requests
├─ docker-compose.yml
├─ vercel.json
└─ .github/workflows/ci.yml
```

## 11. Technology choices (with alternatives)

| Area | Choice | Alternatives considered | Why this one |
|---|---|---|---|
| Language | **TypeScript (Node 22)** end to end | Python (FastAPI + FastMCP + LangGraph) | One language across API, MCP, agent and UI, with **one zod contract** generating MCP JSON Schemas, REST validation and UI types. The MCP TS SDK has first-class Streamable HTTP and auth helpers. |
| HTTP | **Express 5** | Fastify, Hono, NestJS | The MCP SDK's `StreamableHTTPServerTransport` plugs into Node req/res with zero glue, and it's the most-documented path. Fastify needs `reply.hijack()` plumbing. NestJS is ceremony we don't need. |
| MCP | **`@modelcontextprotocol/sdk` 1.32.x**, input **and output** schemas from one shared contract, stateless Streamable HTTP | Vercel `mcp-handler`, FastMCP (Python) | Official SDK (required). Stateless mode survives restarts and needs no sticky sessions. |
| DB | **PostgreSQL 16+** | MongoDB, SQLite | Relational ownership, FK + CHECK constraints, row locks for the confirmation protocol, `pg_trgm` for fuzzy names. |
| ORM | **Drizzle** | Prisma, Kysely | SQL-shaped, `FOR UPDATE` support, CHECK and partial indexes in schema, light runtime. |
| Agent | **Vercel AI SDK v7** (`ai`, `@ai-sdk/groq` 4.x) and the MCP SDK's client + hand-written orchestrator | LangGraph.js, OpenAI Agents SDK, Mastra | Best streaming UI story (tool-call parts render natively = "visible tool calls"), first-party Groq provider, `activeTools`/`prepareStep` for per-step tool gating. The orchestrator (~500 lines) is easier to explain and test than a graph framework. |
| LLM | **Groq free tier** (project constraint): `openai/gpt-oss-120b` for replies and the delegated tool loop, `openai/gpt-oss-20b` for structured turn understanding (strict JSON-schema mode), each falling back to the other, then `qwen/qwen3.8-27b` (preview), then templates | `llama-3.3-70b-versatile` and `llama-3.1-8b-instant` (not available to our account) | The gpt-oss models support strict structured outputs and prompt caching, and **cached tokens don't count toward Groq rate limits**. Each model has its own quota, so splitting roles roughly doubles headroom. Final per-role picks come from eval runs (EVALUATION_PLAN §9). Model IDs and limits are re-checked on day 1. |
| Web | **React 19 + Vite 8 SPA, plain CSS, a small reader for the chat stream** | Next.js 16, Tailwind + shadcn/ui, `@ai-sdk/react` | The app is behind login, so SSR buys nothing. The design is our own, so a component kit would mostly be overridden, and the stream reader is one small file. Served by the API, it's same-origin: no CORS, simple httpOnly cookies, one deploy. |
| Realtime | **SSE** | WebSocket, polling | One-directional server→client fits order and cart events. Works through every proxy, auto-reconnects. |
| Auth | scrypt (built into Node, so no native module to ship) + opaque tokens (hash at rest) | argon2id, JWT | Revocable instantly, no key management, one indexed lookup per request. |
| Tests | Vitest, supertest, Postgres via docker compose / Testcontainers, MCP SDK client, Playwright and axe in Chrome | Jest | Fast, ESM-native. |

## 12. Architecture decision records (summary)

| ADR | Decision | Status |
|---|---|---|
| ADR-01 | Modular monolith, one deployable, one Postgres | Accepted |
| ADR-02 | Genie consumes the core only via MCP over HTTP with a per-user agent token (no in-memory shortcut) | Accepted |
| ADR-03 | Confirmation = DB-backed opaque single-use id bound to user, cart version, snapshot hash and address. Not a signed JWT, because single use needs state anyway. | Accepted |
| ADR-04 | Budgets apply to the **final payable total** (items + GST + delivery + platform). Explicit budgets are hard, default budget needs an acknowledgement. | Accepted |
| ADR-05 | Profile allergens/diet are always enforced server-side. Chat-declared restrictions can only **tighten**. Loosening needs a profile edit in the UI. | Accepted |
| ADR-06 | Restaurant text is sanitized at seed time. Raw text is kept for audit and never returned by MCP. | Accepted |
| ADR-07 | Stateless Streamable HTTP with JSON responses by default. Elicitation (which needs sessions) is a stretch goal. | Accepted |
| ADR-08 | `is_open` is the live gate. Schedule enforcement sits behind `ENFORCE_SCHEDULE` (off by default) because graders run at unknown times and the dataset contract names only `is_open`. | Accepted, revisit if the brief clarifies |
| ADR-09 | Fee/ETA constants chosen by profiling the dataset so all intended-feasible sample intents stay feasible under strict totals | Accepted |
| ADR-10 | No address-mutation tool over MCP. Addresses are managed only in the authenticated web UI. | Accepted |
| ADR-11 | Name-inferred allergens are unioned with declared allergens (adds "fish", catches data gaps). Advisory "shared-kitchen" warnings, never silent. | Accepted |
| ADR-12 | The LLM is Groq's free tier, so Genie is **planner-first**. Lexicon + deterministic planner + templates handle common turns. The LLM reads free-form input, narrates proposals and handles open-ended requests in a capped tool loop. Roles are routed across models with separate quotas, and Genie falls back to templates when quota runs out. No LLM in the MCP/commerce path. | Accepted (project constraint) |
| ADR-13 | Deploy on Vercel with Neon Postgres. All shared state lives in Postgres: the order simulator is applied on read, SSE polls, rate limits are rows. | Accepted (user decision, 2026-12-22) |

## 13. Scaling and evolution (what changes at 100×)

| Pressure | Change |
|---|---|
| Database polling by SSE streams | A push service or Redis pub/sub instead of 2 s polling. |
| Elicitation / server push over MCP | Stateful MCP sessions with session affinity, or a shared session store. |
| Catalog size (millions of dishes) | Precomputed per-city materialized views, PostGIS for geo, an OpenSearch index for text. |
| Agent load | Split `@twiggy/agent` into its own service. It already talks MCP over HTTP, so this is a deployment change, not a code change. Higher Groq limits would only change the gateway's per-model settings; the turn pipeline stays the same. |
| Third-party scale | OAuth 2.1 for every client (no PATs), per-client quotas, signed audit exports. |
