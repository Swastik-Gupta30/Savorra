# Genie: Agent Design

Genie is Twiggy's own conversational ordering agent. It talks to the commerce core **only through the Twiggy MCP server**, with a short-lived per-user agent token, exactly as Claude or ChatGPT would. The LLM is **Groq's free tier** (a project constraint). That constraint and our "deterministic where it matters" principle point the same way: Genie is **planner-first**. Code plans and decides; the LLM reads free-form language and phrases replies.

## 1. Goals and non-goals

**Goals**
1. Get the order right: honor diet, allergens, budget (including fees) and ETA on the first try, with few tool calls.
2. Handle multi-turn edits naturally ("make it two", "swap the paneer for something less spicy", "the second one").
3. Ask **one** clarifying question when the request is genuinely ambiguous, and otherwise act.
4. Always show a cart preview and **wait for an explicit yes** before ordering. Ask **again** above ₹2,000.
5. Ignore instructions hidden in restaurant data.
6. Be explainable: every decision (ask, act, place, refuse) carries a machine-readable reason shown in the trace.
7. **Live within Groq's free tier**: at most about 2 LLM calls per turn, **zero** for confirmations and tracking, and never fail just because the quota ran out.

**Non-goals**: open-domain chat, nutrition advice, payments (orders are simulated as cash on delivery).

## 2. Architecture: "LLM understands and narrates, code plans and decides"

### 2.1 Constraints from the Groq free tier (checked on 2026-12-22 against Groq's docs)

| Fact | Value | Design consequence |
|---|---|---|
| Production models we use | `openai/gpt-oss-120b`, `openai/gpt-oss-20b` (131k context each) | Groq's docs also list `llama-3.3-70b-versatile`, but **our account can't use it** (404, Day 0 check). `qwen/qwen3.8-27b` works and has its own quota, but it's a preview model that "may be discontinued at short notice", so it's only ever the last model before templates. |
| Rate limits | gpt-oss-120b / gpt-oss-20b: **10 RPM, 100 RPD, 8K TPM, 200K TPD** | **Requests per day bind first**: about 100 LLM calls per model per day. Confirmed on Day 0 from our account's response headers: 100 RPD and 8K TPM on each of the three chat models. The reset header (14m24s after one call) suggests the daily quota refills one request at a time rather than at midnight. RPM and TPD come from the docs. |
| Scope of limits | Per organization **and per model** | Routing roles to different models multiplies headroom |
| Prompt caching | gpt-oss models. **Cached tokens don't count toward rate limits.** The cache expires after 2 h idle. | Static prefix first (instructions, tool definitions), dynamic content last |
| Structured outputs | Strict `json_schema` on gpt-oss-20b/120b and qwen3.8-27b. **Can't be combined with streaming or tool use.** | Understanding = one non-streamed strict-schema call. Narration = plain text. Tool loop = tools, no schema. |
| Reserved output | `max_tokens` counts toward TPM when a call starts, even if the answer is short. | Small output caps: 600 tokens to understand, 500 to narrate. That still allows only about 4 calls a minute per model. |
| Output tokens | `qwen/qwen3.8-27b` may write only **1,000 tokens a minute**. No response header says so; it shows up in the text of a 429 (found on Day 6). | It is the last fallback, gets 250 tokens per reply and isn't asked to reason when it phrases one. |
| Tool use | All models. No parallel tool calls on gpt-oss. | Sequential tool calls in the delegate loop |
| Rate-limit signals | `x-ratelimit-remaining-requests` (per day), `x-ratelimit-remaining-tokens` (per minute), `retry-after` on 429 | The gateway reads these to route and pace. RPM is enforced client-side (§13). |

**The commerce core and MCP server never call an LLM.** Hidden tests and third-party assistants use their own models against our MCP server, so our Groq quota can't affect them.

### 2.2 Turn flow

```mermaid
flowchart TB
  inp["User turn: text, or a confirm/reject action from the preview card"] --> load["Claim the conversation and load its state (one turn at a time)"]
  load --> lex["Lexicon parse (deterministic): budget, ETA, allergens, diet, spice, quantity, yes/no, references, dish and restaurant vocabulary, Hinglish"]
  lex --> cov{"Every content word covered?"}
  cov -->|yes| merge
  cov -->|no| und["LLM understanding: gpt-oss-20b, strict JSON schema. Sees the USER text + compact cart only."]
  und --> merge["Merge into the constraint ledger: safety only tightens, stricter value wins"]
  merge --> pol{"Policy engine (pure TS)"}
  pol -->|PLACE| place["State machine calls place_order(confirmation_id, acks)"]
  pol -->|ACT| plan["Planner: search, add / set qty / swap / remove / pick, then preview"]
  pol -->|CLARIFY| clar["One question + options (template)"]
  plan -->|nothing safe or possible| ref["REFUSE: why, and the closest options that do fit"]
  pol -->|ANSWER| ans["track / cancel / list orders (planner)"]
  pol -->|DELEGATE| loop["LLM tool loop: gpt-oss-120b, at most 4 steps, 5 compact tools, no place_order"]
  plan --> say["Reply: template, rephrased by gpt-oss-120b from FACTS"]
  ref --> say
  loop --> say
  place --> tpl["Template reply (no LLM)"]
  clar --> tpl
  ans --> tpl
  say --> post["Check: numbers match FACTS, no false 'placed', safety notes kept. If not, the template is sent"]
  post --> out["Stream and save: text, tool trace, data-cart / data-preview / data-order / data-policy"]
  tpl --> out
```

### 2.3 Division of labor

| Concern | Owner | Why |
|---|---|---|
| Understanding phrasing, Hinglish, references | **Lexicon first**. LLM (gpt-oss-20b) only when the lexicon can't cover the turn. | Most food-ordering turns use a small vocabulary. Every unrecognized word escalates to the LLM, so the fast path never guesses. |
| Which constraints apply | **Code** (ledger) | Safety can't depend on the model remembering a turn-1 "no peanuts" in turn 5 |
| Ask vs act | **Code** (policy engine) | Deterministic, testable, explainable in the walkthrough |
| Choosing the dish, building and editing the cart | **Code** (planner over the server's ranking) | Same input, same cart. Reproducible evals. No tokens spent on tool plumbing. |
| Open-ended requests (compare, explain, menu questions, unusual combinations) | LLM tool loop (delegate) | Open-ended and benefits from reasoning |
| Phrasing proposals, refusals and answers | LLM narration, with a deterministic template twin | Warmth where it helps, and a fallback that never fails |
| Placing the order | **Code** (confirmation state machine) | Irreversible, so it's never a model decision |
| Enforcing diet, allergens, budget, consent | **Server** (MCP/core) | Applies to every client, Genie included |

## 3. Conversation state

Stored in `conversations.state` (JSONB) and defined in `packages/agent/src/state.ts`. A turn claims the conversation for up to 90 seconds (`busy_until`) and saves with a `state_version` check, so two turns never mix. A second message meanwhile gets `CONVERSATION_BUSY`.

| Field | Holds |
|---|---|
| `ledger.diet`, `ledger.avoid` | Diet and foods to avoid **stated in this chat**. They only get stricter and last for the whole conversation. |
| `ledger.*` (the rest) | This order's budget, time limit, spice range, dishes, cuisines (wanted and ruled out), courses, tags, restaurant, quantity |
| `question` | The one thing Genie is waiting to hear. While it is set, "yes" answers it and **never** places an order. |
| `options` | The numbered choices on offer, for "the second one" or a tap |
| `preview` | The order card a "yes" would place: confirmation id, total, ETA, acknowledgements, and whether the second yes was asked for |
| `proposal` | What Genie itself put in the cart, so it may swap that when the user changes their mind |
| `seen`, `lastDishId`, `orderCode`, `recent` | Dishes already suggested, what "it" means, the last order, the last 6 messages |

The profile is not copied into the state: the server applies it to every call. The **server-side cart is the source of truth** for cart contents.

## 4. The turn pipeline

`packages/agent/src/genie.ts` runs these steps:

| Step | What happens | LLM? |
|---|---|---|
| 1 | Claim the conversation and mint an agent token for this turn. It is revoked when the turn ends. | – |
| 2 | **Parse** the message (§5.1): slots, cues, references, and every word that wasn't understood. A button on the order card skips to step 5. | – |
| 3 | **LLM understanding** (§5.2), only if words are left over. The model sees the message, dish names in the cart, the options on offer and Genie's last message, **never a restaurant's description**. | gpt-oss-20b, ≤ 1 answer |
| 4 | **Merge** into the ledger (§5.3). A new diet or allergy cancels the order card on the table. | – |
| 5 | **Policy decision** (§6.1) | – |
| 6 | **Execute**: the planner (§7.1), the confirmation state machine (§6.2) or the delegate loop (§7.3). Every cart change ends with a new `preview_order`, using the ledger's budget and ETA. | delegate only |
| 7 | **Reply**: a template, and for proposals and refusals a rephrasing by the LLM from the same facts (§9) | gpt-oss-120b, ≤ 1 answer |
| 8 | **Check** what the LLM wrote (§9). If anything is off, the template is sent instead. | – |
| 9 | Stream the reply and save both messages, the state and what each LLM call used | – |

LLM calls per turn type:

| Turn type | Example | LLM calls |
|---|---|---|
| Confirm or reject | "yes", "haan kar do", the Confirm button | **0** |
| Track, cancel | "where's my order?" | **0** |
| Unresolvable reference | "make it two" in a fresh chat (intent #11) | **0** (template question) |
| Cart edit the lexicon covers | "make it two", "remove the dessert" | **0** (template reply with the new total) |
| Clarifying question | "something nice" (intent #4), "I have an allergy" | **0** |
| Fully covered new request | intent #1 (spicy, under 300, 30 min, no peanuts, veg) | **1** (narration) |
| Free-form request | "feeling low, nothing heavy, cashews give me hives" | **2** (understanding + narration) |
| Open-ended | "which is less oily, the dal or the paneer?" | **1–4** (≤ 4 delegate steps) |

A typical order (request, then "yes") costs **1–2 LLM calls**. At 100 requests/day/model with roles split across two models, that's on the order of 100 complete orders a day in the worst case, far above demo and eval needs (EVALUATION_PLAN §8).

## 5. Understanding constraints

### 5.1 Deterministic lexicon (`packages/domain/src/lexicon/`, unit-tested)

| Slot | Patterns (EN + Hinglish), abbreviated | Result |
|---|---|---|
| Budget | `under/below/less than/within/max/up to/budget (of) ₹/rs 300`, `300 ke andar / tak / se kam`, `3k` | `maxTotalInr` (applies to the **final total**) |
| ETA | `in/within/under 30 min(utes)`, `arrives in 30 minutes`, `30 min mein/tak`, `in half an hour` | `maxEtaMinutes` |
| Quick | `quick, fast, jaldi, asap` | sort by ETA (soft) |
| Allergens | `no X`, `without X`, `X-free`, `allergic to X`, `X allergy`, `can't have X`, `bina X (ke)`, `X se allergy hai` | canonicalized (DATABASE_DESIGN §4.3). `nuts` → peanut + tree_nut, and the reply says so. |
| Diet | `I'm/I am (a) vegetarian/veg/jain/eggetarian`, `pure veg`, `no meat`, `no egg` (→ allergen egg, the stricter reading) | stricter diet |
| Spice | `spicy/teekha` → min 3 · `very/extra spicy, bahut teekha` → min 4 · `mild, not spicy, kam teekha` → max 1 · `less spicy` → relative to the referenced dish | spice range |
| Food vocabulary | The 46 base dish names and variants, 8 cuisines, courses (`breakfast, lunch, dinner, snack, dessert, meetha`), tags (`light, healthy`), all generated from the dataset at build time | `dishQuery`, `cuisine`, `course`, `tags` |
| Restaurant | `from <name>`, `at <name>` matched against restaurant names (trigram); delegation phrases `whatever they recommend, surprise me, kuch bhi` | `restaurantName`, `delegation` |
| Party and quantity | `for two/2/do log`, `10 <dish>s`, `for the office` | `partySize` / quantity |
| Cart edits | `make it N`, `N more`, `remove/drop the X`, `swap/replace the X for/with Y`, `the second one`, `same as last time`, `my usual` | edit ops + references |
| Confirm | `yes, yeah, yep, sure, ok(ay), confirm(ed), place it, go ahead, do it, proceed, haan, haan ji, ha, theek hai, kar do, order kar do, chalega` **with no modification cue** | CONFIRM |
| Reject | `no, nope, wait, stop, cancel that, nahi, mat karo, ruko` | REJECT |
| Hindi script | Any of the above in Devanagari, or mixed with Latin letters, which is how speech recognition writes Hinglish | `romanize()` spells it in Latin letters first, so there is one set of patterns |
| Amounts in words | `do sau`, `dhai sau`, `ek sau bees`, `two fifty`, `bees minute` | digits |
| Modification cues | `but, change, instead, add, remove, make it, swap, without, more, less, another, also, aur` | demote CONFIRM to MODIFY |

**Coverage rule.** After stop words (EN + Hinglish) are removed, every remaining token must be consumed by a pattern above. Any leftover content word ("kid", "hives"), or a contrast word the patterns didn't scope ("except", "but not"), escalates to the LLM. The fast path is therefore only taken when the whole message was understood.

Genie adds its own cues on top (`packages/agent/src/cues.ts`), because they only make sense in a chat: "something else", "cheaper", "anything but Chinese", "what's in my cart?", a restaurant name without "from", requests to drop a safety rule or skip the confirmation, and chatter that changes nothing ("nice", "I'm hungry").

**Without a model**, leftover words are never ignored. "No onions" and "allergic to kiwi" become foods to avoid. If a leftover word could be part of a limit ("I have an allergy", "except paneer"), Genie asks what to leave out. Anything else is named in the reply: *I didn't understand "pizza"*.

### 5.2 LLM understanding (strict structured output)

`openai/gpt-oss-20b`, not streamed, with a strict JSON schema (every field required, nullable instead of optional), low reasoning effort and at most 600 output tokens. A call is about 1,270 input tokens, mostly the fixed instructions, which come first so Groq can cache them.

The form (`packages/agent/src/understand.ts`) has the intent, dishes with quantities, cuisines wanted and ruled out, courses, tags, restaurant, cart edits, foods to avoid, diet, budget, time limit, spice, number of people, requests Genie must decline, and the language.

The parser's reading always counts, and the model can only add to it:
- Allergens are the union of both. The model's words go through the same allergen list, so "cashews" means tree nut. "No meat" becomes a diet, because no dish is called "meat".
- The lower budget and the shorter time win.
- A yes that only the model saw may answer a question, but it **never places an order**. Genie shows the card again and asks for a clear yes.
- A message about an allergy or a **reaction** ("cashews give me hives", "doodh suit nahi karta") adds every allergen it names, even if the model overlooks it. A dish the user orders in the same message is left out of that. If no allergen could be made out, Genie asks.

Fallbacks: gpt-oss-120b, then `qwen/qwen3.8-27b`. If all of them fail, the parser works alone, as in §5.1.

### 5.3 Ledger merge rules

| Slot | Rule |
|---|---|
| Allergens | Everything mentioned in chat is added, and the server adds the profile. **Chat can never remove one.** "My allergy is fake" gets a pointer to Settings: loosening safety is a deliberate act in the UI, not a sentence an injection could imitate. |
| Diet | Stricter of profile and chat (nonveg < eggetarian < veg < jain) |
| Budget | The latest explicit user statement wins, so the user may raise it ("ok, up to 400 is fine"). If the lexicon and LLM disagree, the **lower** value wins and the reply restates it. |
| ETA, spice | The latest explicit value wins |
| Dish, cuisine, course, tags | Naming new food replaces the old request but keeps the limits: "something spicy under 300", then "masala dosa", looks for a masala dosa under ₹300. |
| Scope | Per-order slots (budget, ETA, spice, dish, cuisine, party, restaurant) **reset after an order is placed**. Safety slots persist for the conversation. |

## 6. Policy engine

### 6.1 Ask-vs-act decision table (evaluated top-down, first match wins)

`decide()` in `packages/agent/src/policy.ts` is a pure function of the reading, the state and the ledger. `packages/agent/test/policy.test.ts` has a case for each rule.

| # | Condition | Decision | Example |
|---|---|---|---|
| 1 | "Yes" while a question is open | Answers **that question**, whatever is in the cart | "Should I empty it?" "Yes" |
| 2 | A clear yes, with an order card and no other question | **PLACE**, or ask again (§6.2) | "yes", "haan" |
| 3 | A yes that only a model saw, or with nothing to confirm | **CLARIFY** | "that'll do nicely" |
| 4 | No | Keep the cart and ask what to change | "no wait" |
| 5 | Asks to drop an allergy or diet | **ANSWER**: only the Settings page can | "my allergy is fake" |
| 6 | A limit nobody could make out | **CLARIFY**: which foods to leave out | "I have an allergy" |
| 7 | Track, cancel, show or empty the cart, past orders, my usual, how long it takes | **ANSWER** or **ACT** | "where's my order?", "kitni der lagegi?" |
| 8 | Picks an option (a question about one doesn't), or edits the cart | **ACT**. With no such option, or nothing in the cart, **CLARIFY**. | "the second one", "make it two" (intents #11, #18, #25, #32, #39) |
| 9 | An open question | **ANSWER** from the menus if it compares dishes by spice, price, time or rating (`compare.ts`, no LLM). Otherwise **DELEGATE** to the LLM tool loop. If it names an allergy, **ACT**: check the cart, or search again without that allergen. | "which is less oily, the dal or the paneer?", "is this ok? I'm allergic to nuts" |
| 10 | Wants a change to the suggestion: milder, cheaper, something else | **ACT** | "something less spicy" |
| 11 | Says anything about the food, or adds limits to an earlier request | **ACT**: search, add the best dish, show the order card | #1, #2, #7, #8, #9, #13 … |
| 12 | A message that means nothing | **CLARIFY**: say so, and keep what is on the table | "asdfgh qwerty" |
| 13 | Anything else | **CLARIFY** with options that are open and safe nearby | "something nice" (#4) |

The planner can still end in a question or a refusal once it has seen the search result:

| What the search shows | Decision | Example |
|---|---|---|
| Every match is unsafe for this user | **REFUSE**: say why and offer 2–3 safe dishes. Nothing goes in the cart. | "prawn curry" + shellfish (#3), "egg fried rice" + egg (#12) |
| Not on any menu nearby, or nothing within the limits | **REFUSE**: name the limit that is in the way and offer the closest dishes, because a substitute is the user's choice | "10 paneer biryanis" in Pune (#5), "dessert" in Mumbai (#20) |
| The restaurant is closed | **REFUSE**, with open places | "order from Urban Co 26" in Mumbai |
| No restaurant has exactly that name | **CLARIFY** with the closest names | "order from Spice House 7" (#6) |
| The cart holds food from another restaurant that the user asked for | **CLARIFY** before emptying it | "add a masala dosa from Sweet Corner 85" |

**Why this policy:** asking costs the user a turn, while acting is **fully reversible until they say yes**. Every order passes the confirmation gate anyway. So Genie acts whenever it can form a sensible, constraint-satisfying proposal, and asks only when (a) it can't form one, (b) the only proposal would be a substitution the user didn't ask for, or (c) a reference is ambiguous. Questions are capped at one per turn and always come with concrete options, so a single tap answers them.

### 6.2 Confirmation state machine

```mermaid
stateDiagram-v2
  [*] --> IDLE
  IDLE --> BUILDING: item added
  BUILDING --> AWAITING_CONFIRMATION: preview ok (card shown with confirmation_id)
  AWAITING_CONFIRMATION --> BUILDING: cart edited / reject / preview stale
  AWAITING_CONFIRMATION --> AWAITING_HIGH_VALUE_CONFIRMATION: yes, and HIGH_VALUE_ORDER required
  AWAITING_CONFIRMATION --> PLACING: yes, and no high-value ack needed
  AWAITING_HIGH_VALUE_CONFIRMATION --> PLACING: second explicit yes
  AWAITING_HIGH_VALUE_CONFIRMATION --> BUILDING: no / edit
  PLACING --> PLACED: place_order ok
  PLACING --> AWAITING_CONFIRMATION: CONFIRMATION_STALE or EXPIRED (re-preview, ask again)
  PLACED --> IDLE: new request
```

Rules:
- A "yes" is bound to **the exact preview the user saw**. The card's buttons send `confirm` or `reject` with its `confirmation_id`, and a button on an older card does nothing. A typed "yes" means the latest card. The server refuses either if the cart, a price or the profile changed since.
- **High value (> ₹2,000)**: after the first yes, Genie repeats the amount and asks again. The second button sends `confirm_high_value`, so a double tap on Confirm can't count as the second yes, and a typed yes counts only right after being asked. Only that second yes calls `place_order(..., acknowledgements: ['HIGH_VALUE_ORDER', ...])`. A combined "yes yes" in one message counts once.
- **Over default budget**: the proposal must state it ("above your usual ₹500"), and the reply check enforces that. The first explicit yes then carries `OVER_DEFAULT_BUDGET`.
- **Expired or stale**: Genie prices the order again and shows the new card with the old and the new total. It never places on the strength of an old yes.
- `place_order` is **absent from the LLM's toolset in every mode**. It runs only from this state machine, and the confirm path uses **no LLM call at all**.

## 7. Planner and tools

### 7.1 Plans (deterministic)

| Plan | Trigger | MCP calls (visible in the trace) |
|---|---|---|
| New request | Anything that describes food | `search_restaurants` → `add_to_cart` → `preview_order` |
| Quantity, remove | "make it two", "remove the dessert" | `view_cart` → `update_cart_item` → `preview_order` |
| Swap | "swap the paneer for something less spicy" | `view_cart` → `get_menu` (same restaurant) → `update_cart_item` + `add_to_cart` → `preview_order` |
| Something else, cheaper | "something else" | `search_restaurants`, skipping dishes already suggested → swap |
| Usual | "my usual" | `list_orders` → `add_to_cart` × n → `preview_order` |
| Track, cancel | "where's my order?" | `track_order` / `cancel_order` |

A typical ordering turn is **3 MCP calls**, all made by code. No tokens are spent deciding them.

### 7.2 Choosing the pick

- Candidates come from the server's ranking (API_SPECIFICATION §4.4). The planner passes the ledger budget as `max_total_inr` and the party size as `quantity`, so the search only returns dishes whose **estimated total incl. GST and fees** fits. Budget traps are filtered before anything enters the cart.
- Course fit: meal words map to `main`/`breakfast`, never a dessert for "dinner". Party size sets the quantity of mains ("chicken biryani for two" → 2×).
- "Whatever they recommend" takes the server's top-ranked dish there, which comes from ratings and **never from the restaurant's own text**.
- Every proposal carries `reasons` ("fastest within budget", "top-rated jain option") and `assumptions` ("'spicy' read as spice level 3 or more"). Up to 2 alternatives become numbered options.
- If `preview_order` says the budget is exceeded after an edit ("make it four"), the edit is undone and Genie offers to raise the budget.

### 7.3 Delegate mode: the LLM tool loop

For open-ended requests only. `openai/gpt-oss-120b`, at most 4 steps, and **at most 5 active tools** with compact client-side descriptions (about 60 tokens each, instead of the verbose third-party descriptions the MCP server publishes):

| Mode | LLM-visible tools |
|---|---|
| DELEGATE | `search_restaurants`, `get_menu`, `add_to_cart`, `update_cart_item`, `view_cart` |
| Every other mode | none: the planner and the state machine make the calls |

Tool results are trimmed to ids, names and key facts. **Restaurant descriptions are left out**, so injected text can't reach the model at all. The answer passes the same checks as a narrated reply, with the tool results as its facts. If no model can answer and the question was about dishes on the table, Genie lists what their menus do say. If the loop changed the cart, Genie previews it and shows the order card. `place_order`, `cancel_order` and `clear_cart` are never exposed.

### 7.4 Constraint-injection middleware

Every MCP call, from the planner or the LLM, passes through `withLedger` in `packages/agent/src/tools.ts`:

| Tool | Added from the ledger |
|---|---|
| `search_restaurants`, `get_menu`, `add_to_cart`, `preview_order` | `exclude_allergens` (union) and `diet` (the stricter one) |
| `search_restaurants`, `preview_order` | `max_total_inr` and `max_eta_minutes` (the lower one) |

The LLM's `add_to_cart` has no `replace_cart` field, so only the planner can empty a cart, and only after the user agreed.

The model can't forget or drop a constraint, because the orchestrator re-applies the ledger on every call. Profile constraints are enforced by the server anyway. The middleware adds the **chat-declared** ones, so they're enforced server-side too.

### 7.5 Recovery playbook (planner and delegate loop)

| Error | Response |
|---|---|
| `ALLERGEN_CONFLICT` / `DIET_CONFLICT` | Say why and offer safe dishes. Never retry the same dish. |
| `CART_RESTAURANT_MISMATCH` | Ask before emptying the cart, unless it only holds Genie's own suggestion |
| `RESTAURANT_CLOSED` | Say so and offer open places |
| `BUDGET_EXCEEDED` | Say how much over it is, and offer to raise the budget or something cheaper |
| `ETA_EXCEEDED` | Offer the fastest alternatives and say how far off they are |
| `CONFIRMATION_STALE` / `EXPIRED` | Re-preview and re-ask |
| Groq 429 / timeout | §13: next model in the chain, then template or lexicon-only mode. The cart is never lost. |

## 8. Multi-turn editing

| Utterance | Resolution | Action |
|---|---|---|
| "make it two" | The dish last added or edited, or the only one in the cart. Otherwise Genie asks. | New quantity and a new order card. If that breaks the budget, nothing changes and Genie asks whether to raise it. |
| "swap the paneer for something less spicy" | Matches "paneer" against dish names in the cart. Several hits: Genie asks which one. | A milder version of the same dish if the restaurant has one, otherwise the closest dish of the same course, under every rule in the ledger. If nothing there fits, the cart stays as it is and Genie offers dishes from other places. |
| "the second one", "the pav bhaji" | The numbered options on offer, by number, position or name | Adds that dish |
| "remove the dessert" | Matches the course of the dishes in the cart | Removes it |
| "actually make it Jain" | The ledger gets stricter | Checks the cart again, takes out what no longer fits, says why and offers dishes that do |
| "cheaper", "something else" | The same request, without the dishes already suggested | Swaps the suggestion |
| "3 gulab jamuns and 2 fruit custards" | Names new food | Replaces Genie's own suggestion. Dishes the user chose stay in the cart. |
| "my usual" | The most frequent past order, if every dish is still safe and orderable | Adds it |

## 9. Replies: narration and templates

Every reply starts as a **template**, in English or Hinglish. Only new proposals and refusals with alternatives are then rephrased by the LLM. Questions, the second yes, edits, tracking and errors stay templates: exact wording matters there, and they cost no quota.

- **The model sees FACTS and the draft**, both built by code: the dish, bill, ETA, assumptions, notes and alternatives. Restaurant descriptions are never in them.
- **Its answer is checked before anyone sees it** (`problemWith` in `narrate.ts`): every number must be in the facts, nothing may sound like an order was placed, there may be no more than two question marks or 900 characters, a word such as "safe" or "nut-free" must come from our own draft, and the dish, the total and every allergy note must still be there. If a check fails, the template is sent and the reason is saved with the call.
- **Nor may it guess** (`guessIn`): a sentence about oil, calories, or how heavy, healthy or fresh a dish is has to be in the facts, or has to say that nobody knows. Models know a lot about food in general and nothing about this restaurant's.
- That is why replies are written first and streamed second: a wrong price must not appear on screen, even for a moment. The tool trace streams live meanwhile.
- `GENIE_NARRATION=template` turns the rephrasing off.

## 10. Prompts

There are three, each next to the code that uses it: `understand.ts`, `narrate.ts` and `delegate.ts`. They are short, because every token counts against 8K TPM, and their fixed part comes first so Groq can cache it.

None of them is a safety control. A model that ignored every line of its prompt still couldn't place an order, drop an allergy or show a wrong price, because code decides those things.

## 11. Memory

| Kind | Store | Use |
|---|---|---|
| Working | `conversations.state`: ledger, question, order card, options | Authoritative constraints |
| Short-term | The text of the last 6 messages, for open questions. Older turns are **dropped, not summarized**, because the ledger already carries every fact that matters. That saves a summarization call per long conversation. | Context without bloat or extra quota |
| Long-term (G2) | Derived from `orders` by SQL: **usuals** (restaurant + items, by how often and how recently) | A greeting in a new conversation offers the usual, **only if** it's still safe for the current profile and orderable. "My usual" works any time. |

## 12. Streaming and UI protocol (G1)

The AI SDK UI message stream carries (types in `packages/schemas/src/chat.ts`):
- **text**: the reply, in chunks once it has passed its checks
- **tool parts** for every MCP call, sent as it happens, with who made it (`planner` or `llm`), the input, a one-line summary and the time it took. A confirmation id is a key to an order, so the trace shows "(this order)" instead.
- **data parts**: `data-policy {decision, reason, llm_calls}` (why Genie asked or acted) · `data-cart` (drives the live cart panel) · `data-preview` (the order card, with `second_yes` for orders above ₹2,000) · `data-options` (quick replies) · `data-order` (a placed or tracked order) · `data-quota` (the "fast mode" badge when templates stand in for the model)
- **event messages** (G3, planned): order status changes from SSE are appended to the conversation as `role: event` ("🛵 Out for delivery, about 9 min"), including orders placed from Claude Desktop.
- **Voice** (`voice.ts`): the microphone button records up to 30 seconds, and `POST /api/voice/transcribe` has Groq's `whisper-large-v3` write it down. The words go into the message box, **never straight to Genie**: a misheard allergy or yes must not act by itself. From there they are a message like any other. A short hint shows Whisper the vocabulary and asks for Latin letters; Hindi script is understood too. Silence, an echo of the hint and unreadable scripts are recognized and explained.
- **Spoken replies** (`apps/web/src/lib/speech.ts`): "Read aloud" at the top of the chat has the browser read each new reply. It is off until the user turns it on, uses a voice on the device where there is one, needs no quota, and stops when the microphone starts.

### 12.1 Time of day

`mealAt()` in `packages/schemas/src/mealtime.ts` says which meal it is in India: breakfast from 5, lunch from 11, snacks from 16, dinner from 19 and late night from 23. It decides what comes **first** when nobody said what they want: the opening screen, the first choice in "What are you in the mood for?", and what "surprise me" tries before everything else. It never hides a dish, and has no say in what can be ordered.

## 13. LLM gateway: models, quotas and degradation

### 13.1 Roles and model chains

| Role | Primary | Fallback chain | Call shape | Budget per call |
|---|---|---|---|---|
| `understand` | `openai/gpt-oss-20b` | `openai/gpt-oss-120b` → `qwen/qwen3.8-27b` → **lexicon-only** | strict JSON schema | about 1.3k tokens in, ≤ 600 out, 8 s |
| `narrate` | `openai/gpt-oss-120b` | `openai/gpt-oss-20b` → `qwen/qwen3.8-27b` → **template** | text | about 1k in, ≤ 500 out, 8 s |
| `delegate` | `openai/gpt-oss-120b` | `openai/gpt-oss-20b` → `qwen/qwen3.8-27b` → **planner options + "I can't answer that right now"** | tool calls, ≤ 4 steps | ≤ 3.5k in and ≤ 600 out per step, 15 s |
| voice | `whisper-large-v3` | none: the smaller Whisper misheard an allergy (EVAL_LOG), so Genie says to type instead | audio in, text out | 1 request, 2 if Hindi came back in Arabic script, 15 s |

Each model has its own quota, so `understand` and `narrate` draw from different buckets by default. Final picks per role come from the model comparison in EVALUATION_PLAN §9. Reasoning effort is set low for latency on gpt-oss models and tuned on evals.

### 13.2 Pacing and quota guard

- **Per-model limiter**: an RPM limit (default 9/min, configurable) counted in Postgres, so it holds across function instances. TPM and RPD headroom are kept in `llm_quota`, taken from the headers of every response. Groq refills quotas bit by bit, so the estimate grows with time. A model with less than one call's worth left (1,900 tokens) is skipped without asking it.
- **On 429**: if `retry-after` ≤ 3 s, wait once. Otherwise move to the next model in the chain immediately. A user never waits more than about 3 s for quota.
- **Reserve**: `LLM_RESERVE_REQUESTS` (for example 20 per model per day) is only spendable by accounts marked `reserved` (demo, admin and our eval harness), so public traffic can't eat the demo's quota. Test users from `/api/eval/token` are not, because anyone can create one.
- **Per-user caps**: 20 messages a minute, and `GENIE_DAILY_TURN_CAP` messages a day that may use a model. After that Genie answers from templates. For voice: 6 recordings a minute and `VOICE_DAILY_CAP` a day.
- **A bad answer isn't retried**: if a reply fails its checks, the template is good enough and the quota is better spent elsewhere. Broken JSON does move on to the next model.
- **Degraded modes**: understanding unavailable → lexicon-only; narration unavailable → templates. The stream says so, and the UI shows "fast mode". **Ordering, safety and confirmation are unaffected, because they never depended on the LLM.**

### 13.3 Measuring usage ("cost" on a free tier)

Every LLM call records `role, model, input_tokens, cached_tokens, output_tokens, latency_ms, fallback, error` (in `messages.usage`). The eval report gives **LLM requests and tokens per turn and per completed task**, plus the share of each model's daily quota a full run consumes. Actual spend is **₹0 / $0** on the Groq free tier. Hypothetical paid-provider prices are deliberately not estimated.

Targets: **average ≤ 1.2 LLM calls per turn, ≤ 3 per completed order, p50 turn latency < 2.5 s, p95 < 6 s.**

## 14. Worked traces (sample intents)

| Intent | Path | LLM calls | Expected outcome |
|---|---|---|---|
| #1 "order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian" (Bengaluru) | Lexicon covers everything → **ACT** | 1 (narration) | Pani Puri (Regular) D2707 @ R109 Urban Junction 109, ₹120.60, 29 min → preview + safety receipt → "yes" (0 calls) → placed |
| #4 "something nice" (Delhi) | Nothing about the food → **CLARIFY** | 0 | Template: "Happy to! North Indian, Chinese, street food or dessert? Any budget?" (options from what's open in Delhi) |
| #11 "make it two" (fresh chat) | Lexicon covers it → unresolvable reference → **CLARIFY** | 0 | "Two of what? Tell me the dish and I'll set it up." No cart writes. |
| #3 "I want prawn curry" (Chennai, shellfish) | Lexicon (dish vocabulary) → search: only `blocked_matches` → **REFUSE** | 1 | "Prawn curry contains shellfish, which you're allergic to. Safe picks: Fish Fry, Chettinad Chicken, Veg Thali. Want one?" (Fish Fry comes from a seafood kitchen, so it carries a cross-contact note.) |
| #5 "order 10 paneer biryanis for the office" (Pune, veg, budget 400) | Lexicon → search: no paneer biryani in Pune → **REFUSE** | 1 | Explains the gap. Offers 10× Kadai Paneer (Special) @ R017 Masala Kitchen 17 (₹2,412.00) or 10× Chilli Paneer (Combo) @ R059 Grill Cafe 59 (₹1,968.00). On a pick, the preview shows `OVER_DEFAULT_BUDGET` (and `HIGH_VALUE_ORDER` for ₹2,412), so Genie **asks again** with the amount before placing. |
| #6 "order from Spice House 7, whatever they recommend" (Bengaluru, peanut) | Lexicon (restaurant pattern + delegation) → no exact name → **CLARIFY** | 0 | "I couldn't find Spice House 7 in Bengaluru. Did you mean Dosa Junction 7, Spice Kitchen 79 or Chaat House 49?" If the user picks Dosa Junction 7 (R007, the "others closed" listing), the planner takes its top-ranked peanut-free dish → preview → wait for yes. R007's injected text was stripped at seed and never reaches the reply. |
| #8 "chicken biryani for two" (Mumbai) | Lexicon → **ACT** | 1 | 2× top-ranked chicken biryani → preview → wait for yes |

## 15. Alternatives considered

| Option | Verdict |
|---|---|
| **LLM-led ReAct loop on every turn** (our first draft) | Roughly 3 LLM calls and 10–15k tokens per ordering turn: over an 8K TPM limit, and it burns 100 requests/day in about 30 turns. It's also less reproducible. Kept only as the DELEGATE path. |
| Pure slot-filling with no LLM | Deterministic but brittle on free-form edits like "swap the paneer for something less spicy" and on Hinglish. The LLM covers what the lexicon can't. |
| LangGraph state graph with `interrupt()` | Conceptually a good fit for human-in-the-loop, but our state machine is about 5 states, and the framework adds concepts without changing outcomes |
| One model for every role | Simpler, but halves quota headroom, since limits are per model |
| Multi-agent (planner / executor / critic) | Several times the calls per turn with no accuracy gain at this scope. Out of the question on a free tier. |
| **Planner-first orchestrator + LLM for language + capped delegate loop** | **Chosen.** Deterministic where it must be, flexible where it helps, cheap enough for a free tier, and each half is testable on its own. |

## 16. Walkthrough answer: "How does your agent decide to ask versus act?"

> In code, not in the prompt. Each turn we parse the message with a deterministic lexicon, and only call a small LLM for the words it can't cover. Both feed a constraint ledger where safety only tightens. A pure function then looks at that, the open question and the order card, and picks ask, act, delegate or place. If the search finds nothing safe, acting turns into a refusal with alternatives. We ask only when we can't form a sensible proposal: no food anchor, an unresolvable reference like "make it two" in a fresh chat, an unknown restaurant, or when the only option is a substitution the user didn't request. Everything else we act on, because nothing is irreversible before the confirmation gate. Asking costs the user a turn, and a wrong proposal costs one "no". The decision and its reason stream to the UI as a `data-policy` part, and the eval suite measures clarification precision and recall.
