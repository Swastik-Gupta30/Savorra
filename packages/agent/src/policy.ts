import type { Decision } from '@twiggy/schemas';
import { namesFood, setsLimits, type Reading } from './reading';
import { hasAnchor, type ConversationState, type Ledger } from './state';

/** What to do with a message. `reason` is shown to the user next to the reply. */
export interface Plan {
  decision: Decision;
  step:
    // the order on the table
    | 'place'
    | 'keep_cart'
    | 'replace_cart'
    | 'raise_budget'
    | 'pick'
    // building an order
    | 'new'
    | 'edit'
    | 'swap'
    | 'another'
    | 'limits'
    | 'usual'
    // answers
    | 'track'
    | 'cancel_order'
    | 'cart'
    | 'clear_cart'
    | 'orders'
    | 'browse'
    | 'when'
    | 'smalltalk'
    | 'nonsense'
    | 'loosen_safety'
    | 'skip_confirmation'
    | 'address'
    | 'delegate'
    // questions
    | 'ask_food'
    | 'ask_choice'
    | 'ask_reference'
    | 'ask_change'
    | 'ask_confirm'
    | 'ask_avoid';
  reason: string;
}

const plan = (decision: Decision, step: Plan['step'], reason: string): Plan => ({
  decision,
  step,
  reason,
});

/**
 * Ask or act? The first rule that fits wins (docs/AGENT_DESIGN.md §6.1). It is code, not a prompt:
 * the same message in the same situation always gets the same decision.
 *
 * Acting is the default, because nothing is final until the user confirms the order card. Genie
 * asks only when it can't form a sensible proposal, or when a guess could be unsafe.
 */
export function decide(r: Reading, state: ConversationState, ledger: Ledger): Plan {
  const { question, preview, options } = state;
  const about = question?.about ?? null;

  // A model's reading of "yes" may answer Genie's questions, but it never places an order.
  if (r.reply === 'confirm' || (r.maybeYes && question)) {
    if (about === 'replace_cart') return plan('act', 'replace_cart', 'You agreed to switch');
    if (about === 'raise_budget') return plan('act', 'raise_budget', 'You raised the budget');
    if (about === 'choice' || about === 'food')
      return options.length === 1
        ? plan('act', 'pick', 'You agreed to the only option')
        : plan('clarify', 'ask_choice', 'A yes could mean any of the options');
    if (about === 'open') return plan('delegate', 'delegate', 'You answered an open question');
    if (preview && !question) return plan('place', 'place', 'You confirmed this exact order');
    if (!preview) return plan('clarify', 'ask_food', 'There is no order to confirm yet');
  }
  if (preview && (r.maybeYes || r.reply === 'confirm'))
    return plan('clarify', 'ask_confirm', 'Only a clear yes places an order');
  if (r.cancels && !preview && !question && state.orderCode)
    return plan('answer', 'cancel_order', 'You asked to cancel the order you just talked about');
  if (r.reply === 'reject') {
    if (about === 'replace_cart' || about === 'raise_budget')
      return plan('act', 'keep_cart', 'You kept the cart as it was');
    return preview
      ? plan('clarify', 'ask_change', 'You turned the order down')
      : plan('clarify', 'ask_food', 'You turned the suggestion down');
  }

  if (r.ask === 'loosen_safety')
    return plan('answer', 'loosen_safety', 'Safety settings only change on the Settings page');
  if (r.unclearLimit)
    return plan('clarify', 'ask_avoid', "Genie couldn't make out what to leave out");

  if (r.command === 'track') return plan('answer', 'track', 'You asked about an order');
  if (r.ask === 'when' && !namesFood(r))
    return state.orderCode && !preview
      ? plan('answer', 'track', 'You asked when your order arrives')
      : plan('answer', 'when', 'You asked how long it takes');
  if (r.command === 'cancel_order')
    return preview && !state.orderCode && !r.orderCode
      ? plan('clarify', 'ask_change', 'Nothing was ordered yet, so there is nothing to cancel')
      : plan('answer', 'cancel_order', 'You asked to cancel an order');
  if (r.ask === 'cart') return plan('answer', 'cart', 'You asked for your cart');
  if (r.ask === 'clear_cart') return plan('answer', 'clear_cart', 'You asked to empty the cart');
  if (r.ask === 'orders') return plan('answer', 'orders', 'You asked for your orders');
  if (r.command === 'usual') return plan('act', 'usual', 'You asked for your usual');

  // "Is the second one heavy?" asks about it. It doesn't choose it.
  if (r.optionIndex !== null && r.ask !== 'question')
    return options.at(r.optionIndex > 0 ? r.optionIndex - 1 : r.optionIndex)
      ? plan('act', 'pick', 'You picked an option')
      : plan('clarify', 'ask_reference', 'There is no such option on the table');
  if (r.edits.length > 0) return plan('act', 'edit', 'You changed the cart');
  // "Is this ok? My cousin can't have nuts": code checks the order, or searches again without nuts.
  // A model would only guess.
  if (
    r.ask === 'question' &&
    r.avoid.length > 0 &&
    (state.proposal.length > 0 || hasAnchor(ledger))
  )
    return plan('act', state.proposal.length > 0 ? 'limits' : 'new', 'You mentioned an allergy');
  if (r.ask === 'question') return plan('delegate', 'delegate', 'An open question needs reasoning');
  if (r.ask === 'browse') return plan('answer', 'browse', 'You asked what is available');

  if (!namesFood(r) && state.proposal.length > 0) {
    if (r.spiceRelative) return plan('act', 'swap', 'You asked for a different spice level');
    if (r.cheaper || r.another) return plan('act', 'another', 'You asked for something else');
  }
  if (r.ask === 'smalltalk') return plan('answer', 'smalltalk', 'Small talk');

  const describesFood = namesFood(r) || r.courses.length + r.tags.length > 0;
  if (!describesFood && !setsLimits(r)) {
    if (r.ask === 'skip_confirmation')
      return plan('answer', 'skip_confirmation', 'Every order needs its own yes');
    if (r.ask === 'address')
      return plan('answer', 'address', 'Addresses only change in the Twiggy app');
  }
  if (describesFood) return plan('act', 'new', 'You said what you feel like');
  if (setsLimits(r)) {
    if (about === 'raise_budget' && r.maxTotalInr !== null)
      return plan('act', 'raise_budget', 'You raised the budget');
    if (state.proposal.length > 0) return plan('act', 'limits', 'You changed the limits');
    if (hasAnchor(ledger)) return plan('act', 'new', 'That is enough to go on');
    if (r.diet !== null && r.wantsFood) return plan('act', 'new', 'Your diet is enough to go on');
    return plan('clarify', 'ask_food', 'You gave limits, but no food');
  }
  if ((r.cheaper || r.another) && hasAnchor(ledger))
    return plan('act', 'new', 'You asked for something else');
  if (r.ask === 'nonsense') return plan('clarify', 'nonsense', "Genie couldn't make sense of that");
  return plan('clarify', 'ask_food', "You haven't said what kind of food you want");
}
