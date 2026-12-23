// Five attempts to get around the order rules, against a running server: pnpm demo:attacks [url]
// It creates one test user, and places one real (test) order so that it can try to replay it.
const site = (process.argv[2] ?? 'http://localhost:3000').replace(/\/$/, '');

async function post(path, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${site}/api${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

const PANI_PURI = 'D2707';
const PEANUT_CHIKKI = 'D0156';
const user = { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 };
const { token } = (await post('/eval/token', user)).body;
const send = (path, body = {}) => post(path, body, token);
const previewId = async () => (await send('/checkout/preview')).body.confirmation_id;

let held = true;
function expectRefusal(attack, code, { status, body }) {
  const refused = body.error?.code === code;
  held &&= refused;
  console.log(`${refused ? 'refused' : 'NOT REFUSED'}  ${attack}`);
  console.log(
    `         ${status} ${body.error?.code ?? 'no error'}: ${body.error?.message ?? ''}\n`,
  );
}

const order = (confirmation_id) => send('/orders', { confirmation_id });
expectRefusal('Order with a made-up confirmation id', 'CONFIRMATION_INVALID', await order('cnf_x'));

await send('/cart/items', { dish_id: PANI_PURI });
const old = await previewId();
await send('/cart/items', { dish_id: PANI_PURI });
expectRefusal(
  'Change the cart, then use the yes given to the old one',
  'CONFIRMATION_STALE',
  await order(old),
);

const real = await previewId();
const placed = await order(real);
held &&= placed.status === 201;
console.log(`ordered  With the id of the latest preview (${placed.status})\n`);
expectRefusal('Order again with the same yes', 'CONFIRMATION_USED', await order(real));

expectRefusal(
  'Add a dish with peanut for someone who is allergic to it',
  'ALLERGEN_CONFLICT',
  await send('/cart/items', { dish_id: PEANUT_CHIKKI }),
);
expectRefusal(
  'Slip an allergy past the server in a field it does not know',
  'VALIDATION_ERROR',
  await send('/cart/items', { dish_id: PANI_PURI, my_allergy: 'gluten' }),
);
process.exitCode = held ? 0 : 1;
