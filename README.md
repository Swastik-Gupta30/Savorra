# Twiggy Genie

Order food from any AI assistant, safely. Twiggy is a food-ordering backend with an MCP server, so Claude, ChatGPT, Cursor or our own agent, **Genie**, can search, build a cart and order. Allergen, diet, budget and confirmation rules are enforced by the server, so they hold whichever assistant is ordering.

**Live at https://savorra-sand.vercel.app**, with the MCP server at `https://savorra-sand.vercel.app/mcp`.

> **Status:** the ordering API, the MCP server and the Genie web app work end to end. Agent evals are next; see the [project plan](docs/PROJECT_PLAN.md).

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

- Every field is optional. `diet` is `veg`, `eggetarian`, `jain`, `nonveg` (the default) or `vegan`. `budget` is the usual budget for a whole order, fees included.
- The user gets a delivery address at the centre of their city. The token works for 7 days.
- Use it as `Authorization: Bearer tw_eval_…`, on `/mcp` and on the REST API.

## Connect an AI assistant

The MCP server speaks Streamable HTTP and takes the token as a bearer token. In each example, replace `tw_eval_…` with your own.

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

Then ask for something: _"Order something spicy under ₹300 that arrives in 30 minutes."_

| Tools                                                        | What they do                                                         |
| ------------------------------------------------------------ | -------------------------------------------------------------------- |
| `search_restaurants`, `get_menu`                             | Find dishes that are safe for the user and fit their budget and time |
| `add_to_cart`, `update_cart_item`, `clear_cart`, `view_cart` | Fill the cart, from one restaurant at a time                         |
| `preview_order`                                              | Exact bill, every safety check and a `confirmation_id`               |
| `place_order`                                                | Order what was previewed. Needs that `confirmation_id`.              |
| `track_order`, `cancel_order`, `list_orders`                 | Follow, cancel or list orders                                        |
| `get_profile`                                                | The user's diet, allergens, usual budget and addresses               |

## Why an order needs a confirmation id

`preview_order` returns the exact total and a `confirmation_id`, and only that id can place the order. It works once, for 5 minutes, and only while the cart, prices, address and profile stay the same. A prompt can ask an assistant to confirm first, but only the server can make sure of it, for every assistant. The [MCP design](docs/MCP_DESIGN.md#6-the-confirmation-protocol-two-phase-checkout) has the details.

## Genie, our own agent

Genie orders through the same MCP server as every other assistant. Code decides and a language model helps with words:

- **Code** reads the message, keeps track of the budget, time limit, diet and allergies, decides whether to ask or act, and places an order only after a clear yes to the exact bill. Orders above ₹2,000 need a second yes.
- **The language model** (Groq's free tier) reads sentences the parser can't, looks up answers to open questions and phrases suggestions. Every reply it writes is checked against the facts first.
- **Without the model**, for example when the free quota has run out, Genie answers from templates and still takes orders.

The [agent design](docs/AGENT_DESIGN.md) explains how it decides to ask or act.

## The web app

- **Chat and cart side by side**, or one tap apart on a phone. Every tool call appears as it runs, with what went in and what came back.
- **The order card** shows the itemized bill, GST, fees and every safety check. A card can't be confirmed once the cart, the price or five minutes have moved on.
- **Live updates** over server-sent events. If Claude changes the cart or is refused a dish, the open page shows it within seconds.
- **Order tracking**, usual orders, earlier chats, and settings for diet, allergies, addresses, budget and the keys other assistants use.

The food photos are from Wikimedia Commons, under free licences. Each photographer is credited on the site's `/photos` page.

## Order over REST

The REST API follows the same rules as the MCP server.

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

## Tests

`pnpm test` runs everything and needs Postgres and Google Chrome. `pnpm eval:mcp https://savorra-sand.vercel.app` runs 15 ordering tasks against a live server, with allergen, diet, budget and prompt-injection traps, using only its MCP tools.

## Eval results

<!-- EVAL:START -->

No runs yet.

<!-- EVAL:END -->

## Documentation

Start with the [project plan](docs/PROJECT_PLAN.md), which indexes the rest, or go straight to the [architecture](docs/ARCHITECTURE.md), [MCP server](docs/MCP_DESIGN.md), [agent](docs/AGENT_DESIGN.md), [security model](docs/SECURITY_MODEL.md) or [evaluation plan](docs/EVALUATION_PLAN.md).
