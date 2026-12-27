# Architecture

One Express app and one PostgreSQL database hold the commerce API, the MCP server and the Genie agent, with the web app on the same origin. It runs on Vercel, next to a Neon database. Every safety rule lives in the commerce core, so it applies to Genie and to any other assistant alike.

## Diagram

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

An order takes two steps. `preview_order` prices the cart, runs every check, saves a snapshot and returns a `confirmation_id`. `place_order` locks the rows, checks everything again against live data and uses up the id, all in one transaction.

## Data model

```mermaid
erDiagram
  users ||--|| user_profiles : has
  users ||--o{ addresses : has
  users ||--o{ auth_tokens : holds
  users ||--o{ carts : owns
  users ||--o{ orders : places
  users ||--o{ conversations : has
  cities ||--o{ restaurants : contains
  cities ||--o{ addresses : contains
  restaurants ||--o{ dishes : serves
  carts ||--o{ cart_items : contains
  dishes ||--o{ cart_items : "is in"
  carts ||--o{ order_previews : "priced as"
  addresses ||--o{ order_previews : "delivered to"
  order_previews ||--o| orders : "becomes"
  orders ||--o{ order_items : contains
  orders ||--o{ order_events : "has timeline"
  conversations ||--o{ messages : contains
```

Also: `tool_calls` and `guardrail_events` (logs), `rate_limits` and `llm_quota` (counters), and `dataset_meta`.

- **The database enforces the important limits itself:** one active cart per user, one active preview per cart, and one order per preview.
- **Only hashes are stored** for tokens and confirmation ids.
- **Money is whole paise.** Order items copy the dish as ordered, so history stays true when a menu changes.
- **Allergens** are the dataset's plus those a dish's name makes clear, such as fish in Fish Fry.

## Trade-offs

| Choice                                                  | Instead of                | Why                                                     | What it costs                                                             |
| ------------------------------------------------------- | ------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------- |
| One app and one database, with lint-enforced boundaries | Separate services         | One deployment, and orders in one transaction           | The parts can't be scaled separately                                      |
| Safety rules in the core                                | Rules in prompts          | They bind assistants we don't control                   | Every new rule is code                                                    |
| Confirmation id stored in the database                  | A signed token            | Single use needs stored state anyway                    | A write for every preview. It can't prove a human agreed elsewhere        |
| Genie calls its own MCP server                          | Direct function calls     | It gets no shortcuts, and tests what others use         | An extra network step for each tool call                                  |
| Code decides, the model helps with words                | A model running the chat  | Free quota, repeatable decisions, safety in code        | The parser needs upkeep, and understands less than a model could          |
| Order status worked out when read; live updates poll    | Background workers, queue | Serverless instances keep no memory or timers           | Repeated database queries for every open page                             |
| `is_open` alone closes a restaurant                     | Enforcing opening hours   | The dataset names `is_open`, and tests run at any hour  | Orders are possible outside published hours unless the setting is on      |
| Injected text removed by patterns when data loads       | A model that screens text | Predictable and free                                    | A new phrasing could slip through; confirmation and allergy checks remain |
| Own bearer tokens                                       | OAuth                     | Simple, and revocable at once                           | ChatGPT's and Claude's built-in connectors can't connect                  |
| TypeScript everywhere                                   | Python and FastAPI        | One set of types for REST, MCP, the agent and the pages | Fewer ready-made agent libraries                                          |

## More detail

[Full architecture and decision records](docs/ARCHITECTURE.md) · [database](docs/DATABASE_DESIGN.md) · [REST API](docs/API_SPECIFICATION.md) · [MCP server](docs/MCP_DESIGN.md) · [agent](docs/AGENT_DESIGN.md) · [security](docs/SECURITY_MODEL.md)
