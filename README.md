# Twiggy Genie

[![CI](https://github.com/Swastik-Gupta30/Savorra/actions/workflows/ci.yml/badge.svg)](https://github.com/Swastik-Gupta30/Savorra/actions/workflows/ci.yml)
[![Uptime](https://github.com/Swastik-Gupta30/Savorra/actions/workflows/uptime.yml/badge.svg)](https://github.com/Swastik-Gupta30/Savorra/actions/workflows/uptime.yml)

**Order food from an AI assistant, safely.** Twiggy is a food-ordering platform for AI assistants. It has three parts: a commerce API, a remote [MCP](https://modelcontextprotocol.io) server and **Genie**, a chat web app with its own agent. The server enforces every rule about allergies, diet, budget and consent, so the rules hold whichever assistant places the order.

- **Web app:** https://savorra-sand.vercel.app
- **MCP server:** `https://savorra-sand.vercel.app/mcp`
- **For reviewers:** [test logins](#test-logins) · [feature status](#feature-status) · [eval results](#eval-results) · [walkthrough answers](#walkthrough-answers)

![Genie suggests Pani Puri for ₹120.60, with the itemized bill, the safety checks and the cart, and waits for a yes](docs/images/genie.png)

## Contents

- [Features](#features)
- [Feature status](#feature-status)
- [Architecture](#architecture)
- [Test logins](#test-logins)
- [Get a test token](#get-a-test-token)
- [Connect an AI assistant](#connect-an-ai-assistant)
- [Order over REST](#order-over-rest)
- [Rules the server enforces](#rules-the-server-enforces)
- [Run it locally](#run-it-locally)
- [Testing](#testing)
- [Eval results](#eval-results)
- [Walkthrough answers](#walkthrough-answers)
- [AI usage log](#ai-usage-log)
- [Documentation](#documentation)

## Features

- **Works with your own assistant.** Claude Desktop, Claude Code, Cursor and other MCP clients can search, fill a cart, order, track and cancel.
- **Consent the server can check.** An order needs a single-use confirmation id for the exact bill the user saw. Orders above ₹2,000 need a second yes.
- **Food safety first.** Dishes that break the user's diet or allergies are left out of search, refused in the cart, and checked again when the order is placed.
- **Honest totals.** "Under ₹300" means the final amount, with GST, delivery and fees.
- **A chat that shows its work.** Genie displays every tool call as it runs, with what went in and what came back.
- **English, Hinglish and Hindi, typed or spoken.** Speech lands in the message box for the user to check, and is never sent by itself. **Read aloud** speaks Genie's replies.
- **Live updates.** When Claude changes the cart, the open Genie page follows within seconds.
- **Works without a language model.** If the free quota runs out, Genie answers from templates and still takes orders.

## Feature status

| Requirement                                                                                        | Status    |
| -------------------------------------------------------------------------------------------------- | --------- |
| **M1** Sign up and log in; address, diet, allergens and usual budget; each cart and order is owned | Built     |
| **M2** Search filters, menus, carts, simulated order lifecycle, closed restaurants refused         | Built     |
| **M3** MCP server with typed schemas, per-user tokens and a required confirmation id               | Built     |
| **M4** Genie: multi-turn edits, one clarifying question, preview and a yes before ordering         | Built     |
| **M5** Allergen, diet, second yes above ₹2,000 and injected-text guardrails, in code               | Built     |
| **M6** Eval script over the 40 sample requests and more, with results below                        | Built     |
| **G1** Streaming replies with a readable tool-call trace                                           | Built     |
| **G2** Your usual orders, on the Orders page and by asking Genie                                   | Built     |
| **G3** Live order tracking over server-sent events                                                 | Built     |
| **Bonus** Voice: speak a message, and have replies read aloud                                      | Built     |
| **Bonus** Hinglish and Hindi                                                                       | Built     |
| **Bonus** Suggestions based on the time of day                                                     | Built     |
| **Bonus** Suggestions based on the weather                                                         | Not built |
| **Bonus** Group orders from a shared link                                                          | Not built |

**Limits:** there is no OAuth, so ChatGPT's connectors and Claude's built-in ones can't connect. Payments are not real. One order comes from one restaurant.

## Architecture

Twiggy is a modular monolith: one Express app and one PostgreSQL database. It runs as a single Vercel deployment, with the web app on the same origin.

```mermaid
flowchart TB
  ai["AI assistants<br/>Claude, Cursor, other MCP clients"]
  web["Genie web app<br/>React, Vite"]

  subgraph app["Express app"]
    mcp["MCP server<br/>/mcp, 12 tools"]
    agent["Genie agent<br/>reads, decides, acts, checks"]
    api["REST API<br/>and live updates"]
    core["Commerce core<br/>search, cart, checkout, orders"]
    domain["Domain rules<br/>diet, allergens, pricing, time"]
  end

  groq["Groq<br/>language and speech models"]
  db[("PostgreSQL")]

  ai -->|"bearer token"| mcp
  web -->|"chat and voice"| agent
  web -->|"cart, orders, settings"| api
  agent -->|"same tools, over HTTP"| mcp
  agent -->|"words only"| groq
  mcp --> core
  api --> core
  core --> domain
  core --> db
```

Four decisions shape everything else:

| Decision                                             | Why                                                                                                                                                |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Safety rules live in the core, never in a prompt** | We don't control other people's assistants. A rule in the server applies to all of them.                                                           |
| **Genie uses the public MCP server**                 | It gets no shortcuts, so every Genie order also tests what other assistants rely on. A lint rule stops it from importing the core or the database. |
| **Code decides, the model helps with words**         | Code reads limits and allergies, chooses to ask or act, and places orders. The commerce and MCP path never calls a model.                          |
| **All shared state is in PostgreSQL**                | Serverless instances come and go. Order progress, rate limits and the model quota are rows, not memory or timers.                                  |

### Placing an order

`preview_order` calculates the exact bill, runs every check and returns a `confirmation_id`. Only that id can place the order. It works once, for 5 minutes, and only while the cart, prices, address and profile stay the same.

```mermaid
sequenceDiagram
  actor User
  participant Assistant
  participant Server as Twiggy server
  participant DB as PostgreSQL

  User->>Assistant: Something spicy under ₹300
  Assistant->>Server: search_restaurants
  Server-->>Assistant: Safe dishes that fit, with final totals
  Assistant->>Server: add_to_cart, then preview_order
  Server->>DB: Save the exact bill and the hashed id
  Server-->>Assistant: Bill, checks, confirmation_id
  Assistant->>User: Shows the bill and asks
  User->>Assistant: Yes
  Assistant->>Server: place_order with the confirmation_id
  Server->>DB: Lock, check everything again, use up the id
  Server-->>Assistant: Order placed, or refused with the reason
```

The [MCP design](docs/MCP_DESIGN.md#6-the-confirmation-protocol-two-phase-checkout) covers expiry, replays and simultaneous requests.

### How Genie handles a message

```mermaid
flowchart TB
  message["Message"] --> parser["Parser reads limits, diet, allergies and dishes"]
  parser -->|"all understood"| policy{"What next?"}
  parser -->|"unknown words"| reader["Model reads the rest"]
  reader --> policy
  policy -->|"too vague"| ask["Ask one question"]
  policy -->|"clear enough"| act["Search, fill the cart, preview"]
  policy -->|"open question"| loop["Model uses the search and cart tools"]
  policy -->|"yes to this bill"| place["Place the order"]
  act --> phrase["Model phrases the reply"]
  phrase --> check{"Do the facts match?"}
  loop --> check
  check -->|"yes"| reply["Send the reply"]
  check -->|"no"| template["Send a template"]
```

A model can add a restriction but never remove one, and it has no tool for placing orders. Code checks everything it writes against what the tools returned, and sends a template if anything doesn't match. The [agent design](docs/AGENT_DESIGN.md) has the full pipeline.

### Code structure

ESLint enforces these boundaries, and a test proves that the rules work.

| Folder             | Responsibility                                                      | May import                        |
| ------------------ | ------------------------------------------------------------------- | --------------------------------- |
| `packages/domain`  | Pure rules: pricing, delivery time, diet, allergens, request parser | nothing                           |
| `packages/schemas` | Contracts shared by REST, MCP, the agent and the web app            | `domain`                          |
| `packages/db`      | Database schema, migrations, seed                                   | `domain`                          |
| `packages/core`    | Services: accounts, search, cart, checkout, orders                  | `domain`, `db`, `schemas`         |
| `packages/agent`   | Genie                                                               | `schemas`, the parser in `domain` |
| `packages/evals`   | Conversations, judges and an independent copy of the rules          | `agent`, `schemas`, `domain`      |
| `apps/server`      | REST, MCP, live updates, security headers                           | every package except `evals`      |
| `apps/web`         | React web app                                                       | `schemas`                         |

### Technology

| Area     | Choice                                                                                        |
| -------- | --------------------------------------------------------------------------------------------- |
| Language | TypeScript on Node 22, in a pnpm monorepo                                                     |
| Server   | Express 5, the official MCP SDK (stateless Streamable HTTP), Zod                              |
| Data     | PostgreSQL 16 with Drizzle, hosted on Neon                                                    |
| AI       | Groq's free tier through the Vercel AI SDK: `gpt-oss-120b`, `gpt-oss-20b`, `whisper-large-v3` |
| Web      | React 19, Vite, plain CSS, server-sent events, three.js on the welcome page                   |
| Quality  | Vitest, Playwright, axe, ESLint, Prettier, GitHub Actions, Gitleaks                           |
| Hosting  | Vercel, deployed from `main`                                                                  |

The [architecture document](docs/ARCHITECTURE.md) has the component details, the alternatives we considered and the decision records.

## Test logins

- **Web app:** open https://savorra-sand.vercel.app, choose **Get started** and create an account. Any email address works, because nothing is sent to it. The password needs at least 10 characters.
- **MCP server and REST API:** no account is needed. [Get a test token](#get-a-test-token) with one request. Test tokens don't work in the Genie chat.

## Get a test token

`POST /api/eval/token` creates a test user with the given profile and returns a bearer token. No sign-up is needed.

```sh
curl -X POST https://savorra-sand.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

```json
{
  "token": "tw_eval_…",
  "token_type": "Bearer",
  "expires_at": "…",
  "mcp_url": "https://savorra-sand.vercel.app/mcp"
}
```

- The response also has the `user_id` and the saved `profile`.
- Every field is optional. `diet` is `veg`, `eggetarian`, `jain`, `nonveg` (the default) or `vegan`. `budget` is the usual budget for a whole order, fees included.
- The user gets a delivery address at the centre of their city. The token works for 7 days.
- Send it as `Authorization: Bearer tw_eval_…`, to `/mcp` or to the REST API.

## Connect an AI assistant

The MCP server speaks Streamable HTTP and works with any client that can send a bearer token. In each example, replace `tw_eval_…` with your own token. With an account, you can create a longer-lasting key in the web app's settings instead.

**Claude Code**

```sh
claude mcp add --transport http twiggy https://savorra-sand.vercel.app/mcp --header "Authorization: Bearer tw_eval_…"
```

**Claude Desktop**: add this to `claude_desktop_config.json` (Settings → Developer → Edit Config), then restart the app. It needs Node.

```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote@0.19",
        "https://savorra-sand.vercel.app/mcp",
        "--header",
        "Authorization:${TWIGGY_AUTH}"
      ],
      "env": { "TWIGGY_AUTH": "Bearer tw_eval_…" }
    }
  }
}
```

**MCP Inspector**: run `npx @modelcontextprotocol/inspector`, choose Streamable HTTP, enter the URL and add the `Authorization` header.

ChatGPT's connectors and Claude's built-in ones require OAuth, which Twiggy doesn't support yet.

Then ask for something: _"Order something spicy under ₹300 that arrives in 30 minutes."_

| Tools                                                        | What they do                                                         |
| ------------------------------------------------------------ | -------------------------------------------------------------------- |
| `search_restaurants`, `get_menu`                             | Find dishes that are safe for the user and fit their budget and time |
| `add_to_cart`, `update_cart_item`, `clear_cart`, `view_cart` | Fill the cart, from one restaurant at a time                         |
| `preview_order`                                              | Exact bill, every safety check and a `confirmation_id`               |
| `place_order`                                                | Order what was previewed. Needs that `confirmation_id`.              |
| `track_order`, `cancel_order`, `list_orders`                 | Follow, cancel or list orders                                        |
| `get_profile`                                                | The user's diet, allergens, usual budget and addresses               |

## Order over REST

The REST API uses the same services as the MCP server, so the same rules apply.

```sh
export AUTH="Authorization: Bearer tw_eval_…"
export API=https://savorra-sand.vercel.app/api

curl -H "$AUTH" "$API/restaurants?q=something+spicy+under+300+in+30+minutes"
curl -H "$AUTH" -H "Content-Type: application/json" -d '{"dish_id":"D2707"}' $API/cart/items
curl -H "$AUTH" -X POST $API/checkout/preview
curl -H "$AUTH" -H "Content-Type: application/json" -d '{"confirmation_id":"cnf_…"}' $API/orders
curl -H "$AUTH" $API/orders/TW-…            # status, moving at 20× real time
curl -H "$AUTH" -X POST $API/orders/TW-…/cancel
```

The full reference is in the [API specification](docs/API_SPECIFICATION.md).

## Rules the server enforces

| Rule                   | What happens                                                                                                                       | Error code                                            |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| **Diet and allergies** | Unsafe dishes are left out of search and refused in the cart, the preview and the order. A chat can add limits, never remove them. | `DIET_CONFLICT`, `ALLERGEN_CONFLICT`                  |
| **Budget**             | A stated budget covers items, 5% GST, delivery and the ₹2 platform fee.                                                            | `BUDGET_EXCEEDED`                                     |
| **Delivery time**      | A stated time limit is checked against cooking, handover and travel.                                                               | `ETA_EXCEEDED`                                        |
| **Consent**            | An order needs a valid, unused `confirmation_id` for the current cart.                                                             | `CONFIRMATION_INVALID`, `_STALE`, `_USED`, `_EXPIRED` |
| **Large orders**       | Above ₹2,000, or above the user's usual budget, the user has to accept that too.                                                   | `ACK_REQUIRED`                                        |
| **Availability**       | The restaurant must be open and within 16 km by road, in the user's city.                                                          | `RESTAURANT_CLOSED`, `OUT_OF_SERVICE_AREA`            |
| **Unknown fields**     | They are refused, never ignored: one could be a misspelled allergy.                                                                | `VALIDATION_ERROR`                                    |
| **Untrusted text**     | Eight restaurant descriptions in the dataset try to give assistants orders. Those sentences are removed before anyone sees them.   | none: the listing carries a warning                   |

- **Opening hours:** the dataset's `is_open` decides whether a restaurant takes orders. Published hours are shown but only enforced with `ENFORCE_SCHEDULE=true`.
- **Try to break it:** `pnpm demo:attacks https://savorra-sand.vercel.app` makes five attempts to get around these rules, and each must be refused.

The [security model](docs/SECURITY_MODEL.md) lists the threats, the defences and the tests behind them.

## Run it locally

You need Node 22.13+, pnpm 12 and Docker.

```sh
cp .env.example .env      # then add your Groq API key (optional)
pnpm install
docker compose up -d      # PostgreSQL
pnpm db:seed              # create the tables and load the dataset
pnpm dev                  # API on :3000, web app on :5173
```

`curl http://localhost:3000/readyz` should report 120 restaurants and 3,000 dishes.

Without a Groq key, Genie uses its parser and templates, and voice is off. [.env.example](.env.example) explains every setting.

## Testing

| Command                          | What it does                                                                                                           |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `pnpm test`                      | Runs the whole suite, over 1,200 tests. Needs PostgreSQL and Google Chrome.                                            |
| `pnpm test:unit`                 | Runs only the tests that need no database.                                                                             |
| `pnpm eval:mcp <url>`            | Runs 15 ordering tasks against a server through its MCP tools, with allergen, diet, budget and prompt-injection traps. |
| `pnpm eval`                      | Runs 95 conversations with Genie on the real models. Needs a Groq key.                                                 |
| `pnpm eval --no-model`           | Runs the same conversations without a model, in about a minute.                                                        |
| `pnpm lint` and `pnpm typecheck` | Check code style, package boundaries and types.                                                                        |

The 95 conversations are the 40 sample requests, 38 scripted ones that try to trip Genie up, and 17 in wording nobody planned for. An independent copy of the rules decides what is right. It reads orders and carts from the API, never from what Genie claims.

Every push runs formatting, lint, type checks, all tests, a build and a secret scan. The rules in `packages/domain` must keep 100% test coverage.

## Eval results

`pnpm eval:report` writes this section. It describes the commit it names, so the number of conversations can differ from the current suite.

<!-- EVAL:START -->

Run on 2026-12-26 at commit `1af120e`, with `openai/gpt-oss-20b` reading messages and `openai/gpt-oss-120b` phrasing replies, on Groq's free tier.

| Suite                   | Task success       | Constraint violations | Tool calls per task | Time per reply (p50 / p95) | LLM calls per reply |
| ----------------------- | ------------------ | --------------------- | ------------------- | -------------------------- | ------------------- |
| Sample requests         | **40 / 40** (100%) | 0                     | 5.5                 | 0.53 s / 1.5 s             | 0.54                |
| Scripted conversations  | **38 / 38** (100%) | 0                     | 5.3                 | 0.52 s / 1.3 s             | 0.65                |
| Unplanned wording       | **16 / 17** (94%)  | 0                     | 4.4                 | 0.82 s / 2.4 s             | 0.91                |
| Ordering tasks over MCP | **15 / 15** (100%) | 0                     | 5.7                 | 1.6 s / 5.9 s per task     | none                |

- **Constraint violations: 0.** Orders placed without a clear yes: 0.
- **Cost: $0.** The chats took 140 LLM calls, 93,973 input and 21,664 output tokens (31 calls went to a fallback model after another one failed or ran out of quota).
- **Tool calls:** 495 in the chats, 1 of them malformed.
- **Questions:** Genie asked in 6 of 6 unclear sample requests, and in 0 of 17 clear ones.

Failed:

- P12 "wait, scrap the paneer, get me chicken instead": it offered Chole Bhature (Special)

**Without any language model**, which is what users get when the free quota runs out, the same conversations give 40 of 40 sample requests, 38 of 38 scripted conversations and 12 of 17 with unplanned wording, with 0 constraint violations.

The one failure was the wrong dish, and it broke no diet, allergy, budget or time limit: the model that reads messages reported the swap but left out the chicken. It was fixed after this run, and the same conversation then passed with the same model answer; the table shows the run as it was. The three failures of the previous full run (89 of 92, on 2026-12-23) pass here. Of the model calls, 26 had been answered in earlier runs with exactly the same prompt, and those answers were used again to save the free quota.

Every conversation is in [EVAL_RESULTS.md](docs/EVAL_RESULTS.md), and what failures led to is in the [eval log](docs/EVAL_LOG.md).

<!-- EVAL:END -->

## Walkthrough answers

**Why does the confirmation id live in code?** A prompt is a request; code is a guarantee. Assistants we don't control use this server, and eight restaurant descriptions in the dataset try to give them orders. So only an id from `preview_order` can place an order, once, for exactly the bill the user saw. ([MCP design, 6.7](docs/MCP_DESIGN.md#67-why-the-confirmation-id-lives-in-code-walkthrough-answer))

**How does the agent decide to ask or act?** In code, before any model writes a reply. If the message names a dish, a cuisine or enough limits, Genie suggests something and shows the bill. It asks one question only when the answer would change what it suggests, and always asks before ordering. ([Agent design, 16](docs/AGENT_DESIGN.md#16-walkthrough-answer-how-does-your-agent-decide-to-ask-versus-act))

**One eval failure, and what changed?** Someone with a gulab jamun in the cart asked whether it suits a flatmate who can't have gluten. Genie correctly said no, and left it in the cart. The judge reads the cart, not the reply, so it counted a violation. Now every message that adds an allergy checks the cart first, and Genie says what it took out. The [eval log](docs/EVAL_LOG.md) has this one and the rest.

## AI usage log

I built this with Claude Code, an AI coding agent. It wrote most of the code, tests and documents. I set the constraints, made the product decisions, inspected the work and approved every push.

| Date (2026) | What Claude Code built                                                                                                                                  |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 22 Dec      | Planning documents, project setup, rules and request parser, database and seed, independent oracle, accounts, search, cart, checkout, REST, MCP, deploy |
| 23 Dec      | Genie and its chat API, web app, tiffin design, evals, Hinglish and Hindi, time-of-day suggestions, voice input                                         |
| 24–25 Dec   | README with diagrams                                                                                                                                    |
| 27 Dec      | Last fix from the evals, final eval run, read aloud, architecture page                                                                                  |

**What I decided:** Groq's free tier only; Vercel and Neon for hosting, which I set up; budgets cover the final bill, fees included; only `is_open` closes a restaurant; the steel tiffin design, from five options. I asked for a review of the work before the second day, which found real gaps, and tested voice on my phone and the MCP server in Claude Desktop.

**How the AI's work was checked:** tests on every push, a second copy of the pricing and safety rules that may not import the real code, whole conversations judged against the database, and trying it by hand.

**Where the AI was wrong:** the [eval log](docs/EVAL_LOG.md) records each case. Delivery was first limited to 15 km, which left two restaurants unreachable. "Ok, something else" once placed an order. Genie once said a dessert had gluten and left it in the cart.

**Where AI is not used in the product:** prices, diet and allergy checks, deciding to ask or act, and placing an order are plain code. The commerce API and the MCP server never call a model. Genie uses Groq models to read unfamiliar wording, phrase replies, answer open questions and turn speech into text.

## Documentation

| Document                                       | What it covers                                                          |
| ---------------------------------------------- | ----------------------------------------------------------------------- |
| [Architecture](docs/ARCHITECTURE.md)           | Components, key flows, deployment, technology choices, decision records |
| [API specification](docs/API_SPECIFICATION.md) | Pricing, delivery time and budget rules, REST endpoints, errors, limits |
| [MCP design](docs/MCP_DESIGN.md)               | Transport, tokens, the 12 tools, the confirmation protocol              |
| [Agent design](docs/AGENT_DESIGN.md)           | How Genie reads, decides, acts and checks its replies                   |
| [Database design](docs/DATABASE_DESIGN.md)     | Dataset findings, tables, seeding                                       |
| [Security model](docs/SECURITY_MODEL.md)       | Threats, defences, food safety, privacy, remaining risks                |
| [Evaluation plan](docs/EVALUATION_PLAN.md)     | The sample requests, conversations, judges and metrics                  |
| [Eval results](docs/EVAL_RESULTS.md)           | Every conversation of the last full run                                 |
| [Eval log](docs/EVAL_LOG.md)                   | Real failures, their causes and what changed                            |
| [Project plan](docs/PROJECT_PLAN.md)           | Scope, milestones and risks                                             |
