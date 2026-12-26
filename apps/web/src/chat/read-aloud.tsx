import { useEffect, useRef, useState } from 'react';
import { useGenie } from '../lib/genie';
import { canSpeak, hush, speak } from '../lib/speech';
import { Icon } from '../ui/icons';

const REMEMBER = 'twiggy:read-aloud';

/** Turns spoken replies on and off. Saying yes still works the same way: in the box, then sent. */
export function ReadAloud() {
  const { turns } = useGenie();
  const [on, setOn] = useState(() => localStorage.getItem(REMEMBER) === 'on');
  const last = turns.at(-1);
  const reply = last?.status === 'done' ? last.text : null;
  const handled = useRef<string | null>(null);

  useEffect(() => {
    if (last?.live && reply === null) hush(); // a new message: the old answer no longer matters
    if (!last || reply === null || handled.current === last.id) return;
    handled.current = last.id;
    if (on && last.live) speak(reply);
  }, [last, reply, on]);
  useEffect(() => hush, []);

  if (!canSpeak()) return null;
  const toggle = () => {
    setOn(!on);
    localStorage.setItem(REMEMBER, on ? 'off' : 'on');
    // Speaking right away shows that it works, and iPhones only allow it after a tap.
    if (on) hush();
    else speak(reply || 'I will read my replies to you.');
  };
  return (
    <button type="button" className="read-aloud" aria-pressed={on} onClick={toggle}>
      <Icon name={on ? 'sound' : 'mute'} size={18} /> Read aloud
    </button>
  );
}
