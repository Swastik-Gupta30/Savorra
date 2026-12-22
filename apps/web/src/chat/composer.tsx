import { useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useGenie } from '../lib/genie';
import { Icon } from '../ui/icons';

const MAX = 1000;

export function Composer({ placeholder }: { placeholder: string }) {
  const { say, busy, loading } = useGenie();
  const [text, setText] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    if (!box.current) return;
    box.current.style.height = 'auto';
    box.current.style.height = `${box.current.scrollHeight}px`;
  }, [text]);

  const send = (event?: FormEvent) => {
    event?.preventDefault();
    if (busy || loading || text.trim() === '') return;
    say(text.trim());
    setText('');
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send();
    }
  };
  return (
    <form className="composer" onSubmit={send}>
      <label htmlFor="message" className="visually-hidden">
        Message to Genie
      </label>
      <textarea
        id="message"
        ref={box}
        rows={1}
        value={text}
        maxLength={MAX}
        placeholder={placeholder}
        enterKeyHint="send"
        autoComplete="off"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <button type="submit" disabled={busy || loading || text.trim() === ''} aria-label="Send">
        <Icon name="up" size={22} />
      </button>
    </form>
  );
}
