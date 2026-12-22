# Eval log

Real failures found by our tests and evals, and what changed because of them. Newest first.

## 2026-12-22 · Two restaurants could never be ordered from

- **Symptom:** the first run of the independent oracle found 98 options for sample request 14 (Mumbai) and 22 for request 36 (Chennai). The planning-time counts were 115 and 26.
- **Cause:** we refused deliveries beyond 15 road km, and the docs claimed that covered every restaurant. It didn't: R036 is 15.9 km and R008 is 15.6 km from their city's default drop point, so 50 dishes were unreachable for a default test user. The planning script never applied the limit, which hid the mistake.
- **Change:** the limit is now 16 km, and a test checks that every restaurant delivers to its default drop point.
- **Result:** the oracle's counts match the plan for all 40 requests.

## 2026-12-22 · "Allergic to soy, also seafood" was read as wanting seafood

- **Symptom:** a test that puts every allergen word into ten different phrasings failed for "seafood" in three of them.
- **Cause:** "seafood" is both an allergen and a cuisine. The request parser recorded the soy allergy, then treated "seafood" as the kind of food wanted, and reported the message as fully understood. The same happened with "also eggs", which became a dish.
- **Change:** once a message mentions an allergy, a word that can name an allergen is never treated as something the user wants. It is recorded as an allergen or reported as not understood, which sends the message to the LLM or a question.
- **Result:** every allergen word passes in all ten phrasings.
