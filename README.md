# Twiggy Genie

Order food from any AI assistant, safely. Twiggy is a food-ordering backend with an MCP server, so Claude, ChatGPT, Cursor or our own agent, **Genie**, can search, build a cart and order. Allergen, diet, budget and confirmation rules are enforced by the server, so they hold whichever assistant is ordering.

> **Status: under construction.** The business rules, request parser, database and dataset loading are in place. The ordering API, MCP server and Genie are not built yet; see the [project plan](docs/PROJECT_PLAN.md).

## Run it locally

Needs Node 22.13+, pnpm 12 and Docker.

```sh
cp .env.example .env      # then add your Groq API key
pnpm install
docker compose up -d      # Postgres
pnpm db:seed              # create the tables and load the dataset
pnpm dev                  # API on :3000, web app on :5173
```

`curl http://localhost:3000/healthz` should return `{"status":"ok"}`.

## Get a test token

Coming with the MCP server: `POST /api/eval/token` will create a test user and return a bearer token for `/mcp`.

## Eval results

<!-- EVAL:START -->

No runs yet.

<!-- EVAL:END -->

## Documentation

Start with the [project plan](docs/PROJECT_PLAN.md), which indexes the rest, or go straight to the [architecture](docs/ARCHITECTURE.md), [MCP server](docs/MCP_DESIGN.md), [agent](docs/AGENT_DESIGN.md), [security model](docs/SECURITY_MODEL.md) or [evaluation plan](docs/EVALUATION_PLAN.md).
