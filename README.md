# Twiggy Genie

Order food from any AI assistant, safely. Twiggy is a food-ordering backend with an MCP server, so Claude, ChatGPT, Cursor or our own agent, **Genie**, can search, build a cart and order. Allergen, diet, budget and confirmation rules are enforced by the server, so they hold whichever assistant is ordering.

> **Status: under construction.** The ordering API works end to end: accounts, search, cart, two-step checkout and order tracking. The MCP server and Genie are next; see the [project plan](docs/PROJECT_PLAN.md).

## Run it locally

Needs Node 22.13+, pnpm 12 and Docker.

```sh
cp .env.example .env      # then add your Groq API key
pnpm install
docker compose up -d      # Postgres
pnpm db:seed              # create the tables and load the dataset
pnpm dev                  # API on :3000, web app on :5173
```

`curl http://localhost:3000/readyz` should report 120 restaurants and 3,000 dishes.

## Get a test token

`POST /api/eval/token` creates a new test user with this profile and returns a bearer token for them. No sign-up is needed.

```sh
curl -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

```json
{
  "token": "tw_eval_…",
  "token_type": "Bearer",
  "expires_at": "…",
  "mcp_url": "http://localhost:3000/mcp"
}
```

- Every field is optional. `diet` is `veg`, `eggetarian`, `jain`, `nonveg` (the default) or `vegan`. `budget` is the usual budget for a whole order, fees included.
- The user gets a delivery address at the centre of their city. The token works for 7 days.
- `/mcp` arrives with the MCP server. Until then the token works on the REST API.

## Order over REST

The API works in two steps, so nothing is ordered by accident: a preview returns the exact total and a `confirmation_id`, and only that id can place the order. It works once, for 5 minutes, and only while the cart, prices and profile stay the same.

```sh
export AUTH="Authorization: Bearer tw_eval_…"
export API=http://localhost:3000/api

curl -H "$AUTH" "$API/restaurants?q=something+spicy+under+300+in+30+minutes"
curl -H "$AUTH" -H "Content-Type: application/json" -d '{"dish_id":"D2707"}' $API/cart/items
curl -H "$AUTH" -X POST $API/checkout/preview
curl -H "$AUTH" -H "Content-Type: application/json" -d '{"confirmation_id":"cnf_…"}' $API/orders
curl -H "$AUTH" $API/orders/TW-…            # status, moving at 20× real time
curl -H "$AUTH" -X POST $API/orders/TW-…/cancel
```

The full reference is in the [API specification](docs/API_SPECIFICATION.md).

## Eval results

<!-- EVAL:START -->

No runs yet.

<!-- EVAL:END -->

## Documentation

Start with the [project plan](docs/PROJECT_PLAN.md), which indexes the rest, or go straight to the [architecture](docs/ARCHITECTURE.md), [MCP server](docs/MCP_DESIGN.md), [agent](docs/AGENT_DESIGN.md), [security model](docs/SECURITY_MODEL.md) or [evaluation plan](docs/EVALUATION_PLAN.md).
