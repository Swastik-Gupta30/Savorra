import type { ChatOption } from '@twiggy/schemas';
import { photoOf } from '../lib/photos';
import { DishPhoto } from '../ui/food';

/** "Pav Bhaji (Special) from Urban Junction 109, ₹168.90, 42 min" in its parts. */
function partsOf(label: string) {
  const match = /^(.+?) from (.+?), (₹[\d,.]*\d), (\d+ min)(.*)$/.exec(label);
  return match && { dish: match[1], place: match[2], price: match[3], eta: match[4] };
}

export function Options({
  options,
  heading,
  active,
  onPick,
}: {
  options: readonly ChatOption[];
  heading: string | null;
  active: boolean;
  onPick: (say: string) => void;
}) {
  const dishes = options.every((option) => partsOf(option.label));
  return (
    <div className="options">
      {heading && <h4>{heading}</h4>}
      <ul className={dishes ? 'options-dishes' : 'options-words'}>
        {options.map((option) => {
          const parts = partsOf(option.label);
          return (
            <li key={option.n}>
              <button type="button" disabled={!active} onClick={() => onPick(option.say)}>
                {parts ? (
                  <>
                    {photoOf(option.label) && <DishPhoto name={option.label} />}
                    <span className="option-dish">{parts.dish}</span>
                    <span className="option-place">
                      {parts.place}, {parts.eta}
                    </span>
                    <span className="money">{parts.price}</span>
                  </>
                ) : (
                  option.label
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
