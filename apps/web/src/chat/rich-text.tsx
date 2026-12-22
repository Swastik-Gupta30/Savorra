import { Fragment, type ReactNode } from 'react';

/**
 * Genie's replies use bold and line breaks, and nothing else. Everything is rendered as text, so a
 * restaurant's description could never add markup. In a live reply the words come in one after
 * another, in the place they will stay.
 */
export function RichText({ text, live = false }: { text: string; live?: boolean }) {
  let count = 0;
  const words = (part: string): ReactNode =>
    live
      ? part.split(/(?<=\s)/).map((word, index) => (
          <span key={index} className="word" style={{ animationDelay: `${(count += 1) * 16}ms` }}>
            {word}
          </span>
        ))
      : part;
  return text
    .split('\n')
    .map((line, index) => (
      <p key={index}>
        {line
          .split(/\*\*(.+?)\*\*/g)
          .map((part, i) =>
            i % 2 === 1 ? (
              <strong key={i}>{words(part)}</strong>
            ) : (
              <Fragment key={i}>{words(part)}</Fragment>
            ),
          )}
      </p>
    ));
}
