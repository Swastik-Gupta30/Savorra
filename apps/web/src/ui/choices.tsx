import { useState, type FormEvent } from 'react';
import { ALLERGENS, BUDGETS, DIETS, type Allergen, type Diet } from '../lib/diet';
import { inr } from '../lib/format';
import { Field } from './controls';
import { DishPhoto } from './food';
import { Icon } from './icons';

// Used when signing up and in settings, so both ask the same questions the same way.

export function DietChoice({
  value,
  onChange,
}: {
  value: Diet | null;
  onChange: (diet: Diet) => void;
}) {
  return (
    <fieldset className="diets">
      <legend className="visually-hidden">What do you eat?</legend>
      {DIETS.map(({ diet, name, about, dish }) => (
        <label key={diet} className="diet">
          <input
            type="radio"
            name="diet"
            value={diet}
            checked={value === diet}
            onChange={() => onChange(diet)}
          />
          <DishPhoto name={dish} />
          <span>
            <strong>{name}</strong>
            {about}
          </span>
          <Icon name="check" />
        </label>
      ))}
    </fieldset>
  );
}

export function AllergyChoice({
  value,
  other,
  onChange,
  onOther,
}: {
  value: readonly Allergen[];
  other: readonly string[];
  onChange: (allergens: Allergen[]) => void;
  onOther: (terms: string[]) => void;
}) {
  const [text, setText] = useState('');
  const toggle = (allergen: Allergen) =>
    onChange(value.includes(allergen) ? value.filter((a) => a !== allergen) : [...value, allergen]);
  const add = (event: FormEvent) => {
    event.preventDefault();
    const term = text.trim().toLowerCase();
    if (term !== '' && !other.includes(term)) onOther([...other, term]);
    setText('');
  };
  return (
    <div className="allergies">
      <fieldset>
        <legend className="visually-hidden">Allergies</legend>
        {ALLERGENS.map(({ allergen, name, about }) => (
          <label key={allergen} className="allergy">
            <input
              type="checkbox"
              checked={value.includes(allergen)}
              onChange={() => toggle(allergen)}
            />
            <strong>{name}</strong>
            <span>{about}</span>
          </label>
        ))}
      </fieldset>
      <form onSubmit={add} className="other-allergy">
        <Field
          label="Anything else?"
          placeholder="kiwi"
          value={text}
          maxLength={40}
          onChange={(event) => setText(event.target.value)}
          hint="Menus don't list these, so Twiggy leaves out dishes with it in their name. Check with the restaurant too."
        />
        <button type="submit" className="button button-plain" disabled={text.trim() === ''}>
          Add
        </button>
      </form>
      {other.length > 0 && (
        <ul className="terms">
          {other.map((term) => (
            <li key={term}>
              {term}
              <button
                type="button"
                aria-label={`Remove ${term}`}
                onClick={() => onOther(other.filter((o) => o !== term))}
              >
                <Icon name="close" size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function BudgetChoice({
  value,
  onChange,
}: {
  value: number | null;
  onChange: (budget: number | null) => void;
}) {
  return (
    <div className="budgets">
      <fieldset>
        <legend className="visually-hidden">Usual budget</legend>
        {[...BUDGETS, null].map((amount) => (
          <label key={amount ?? 'none'} className="budget-pick">
            <input
              type="radio"
              name="budget"
              checked={value === amount}
              onChange={() => onChange(amount)}
            />
            {amount === null ? 'No limit' : inr(amount)}
          </label>
        ))}
      </fieldset>
      <Field
        label="Or your own amount"
        prefix="₹"
        type="number"
        inputMode="numeric"
        min={1}
        max={1_000_000}
        value={value ?? ''}
        onChange={(event) => {
          const amount = Number(event.target.value);
          onChange(amount > 0 ? amount : null);
        }}
      />
    </div>
  );
}
