import { useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useGenie } from '../lib/genie';
import { canRecord, useRecorder } from '../lib/recorder';
import { hush } from '../lib/speech';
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

  // The words wait in the box, next to anything typed before. Only the user sends them.
  const voice = useRecorder((heard) => {
    setText((typed) => `${typed.trim()} ${heard}`.trim().slice(0, MAX));
    // Not on a phone, where the keyboard would cover the words.
    if (matchMedia('(pointer: fine)').matches) box.current?.focus();
  });
  const recording = voice.state === 'listening';
  const waiting = voice.state === 'asking' || voice.state === 'writing';
  const onMic = () => {
    if (recording) voice.stop();
    else if (!waiting) {
      hush(); // or Genie would hear itself
      void voice.start();
    }
  };
  const status = {
    idle: voice.note,
    asking: 'Allow the microphone to talk to Genie.',
    listening: `Listening, ${voice.seconds} s. Tap the square when you are done.`,
    writing: 'Writing it down…',
  }[voice.state];

  const send = (event?: FormEvent) => {
    event?.preventDefault();
    if (busy || loading || text.trim() === '') return;
    say(text.trim());
    voice.clearNote();
    setText('');
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send();
    }
  };
  return (
    <form
      className="composer"
      onSubmit={send}
      onKeyDown={(event) => event.key === 'Escape' && voice.state !== 'idle' && voice.cancel()}
    >
      <p className="composer-status" role="status">
        {/* The seconds are for the eye: read out, they would never stop. */}
        {recording ? <span className="visually-hidden">Listening</span> : status}
        {recording && <span aria-hidden="true">{status}</span>}
        {recording && <small>Groq turns it into text. Twiggy keeps no recording.</small>}
      </p>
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
      {canRecord() && (
        <button
          type="button"
          ref={voice.meter}
          className={recording ? 'mic is-on' : 'mic'}
          aria-disabled={waiting} // not `disabled`, which would drop the keyboard's focus
          onClick={onMic}
          aria-label={recording ? 'Finish recording' : 'Speak your message'}
        >
          <Icon name={recording ? 'square' : 'mic'} size={22} />
        </button>
      )}
      <button type="submit" disabled={busy || loading || text.trim() === ''} aria-label="Send">
        <Icon name="up" size={22} />
      </button>
    </form>
  );
}
