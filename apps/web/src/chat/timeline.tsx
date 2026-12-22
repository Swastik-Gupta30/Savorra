import { useState } from 'react';
import { describeStep, duration, totalMs } from '../lib/steps';
import type { Step, Turn } from '../lib/turns';
import { Icon } from '../ui/icons';
import { Leaf } from '../ui/sprig';

const SHOWN = 7;

/** What Genie is doing, as it does it: every tool call grows a leaf on the stem. */
export function Timeline({ turn, isLast }: { turn: Turn; isLast: boolean }) {
  const { steps, status } = turn;
  const [all, setAll] = useState(false);
  const working = status === 'working' && turn.text === '';
  if (steps.length === 0 && !working) return null;

  const hidden = all || working || steps.length <= SHOWN + 1 ? 0 : steps.length - SHOWN;
  const running = steps.some((step) => !step.output);
  return (
    <section
      className={`timeline ${isLast ? '' : 'is-past'}`}
      aria-label="What Genie did"
      aria-live="off"
    >
      <ol>
        {steps.slice(0, steps.length - hidden).map((step, index) => (
          <TimelineStep key={step.id} step={step} side={index % 2 === 0 ? 'left' : 'right'} />
        ))}
        {working && !running && (
          <li className="step is-thinking">
            <span className="step-leaf step-leaf-left">
              <Leaf />
            </span>
            <span className="step-title">
              {steps.length === 0 ? 'Reading that' : 'Writing back'}
            </span>
          </li>
        )}
      </ol>
      {hidden > 0 ? (
        <button type="button" className="timeline-more" onClick={() => setAll(true)}>
          Show {hidden} more {hidden === 1 ? 'step' : 'steps'}
        </button>
      ) : (
        status === 'done' &&
        steps.length > 1 && (
          <p className="timeline-total">
            {steps.length} steps in {duration(totalMs(steps))}
          </p>
        )
      )}
    </section>
  );
}

function TimelineStep({ step, side }: { step: Step; side: 'left' | 'right' }) {
  const { title, result, state } = describeStep(step);
  const { blocked = [] } = step.output ?? {};
  return (
    <li className={`step is-${state}`}>
      <span className={`step-leaf step-leaf-${side}`}>
        <Leaf />
      </span>
      <details>
        <summary>
          <span className="step-title">{title}</span>
          {step.output && <span className="step-ms">{duration(step.output.ms)}</span>}
          <Icon name="down" size={14} />
          {result !== '' && <span className="step-result">{result}</span>}
        </summary>
        <dl className="step-raw">
          <dt>Tool</dt>
          <dd>
            <code>{step.tool}</code> chosen by{' '}
            {step.caller === 'planner' ? "Genie's rules" : 'the language model'}
          </dd>
          <dt>Sent</dt>
          <dd>
            <code>{JSON.stringify(step.input)}</code>
          </dd>
          {step.output && (
            <>
              <dt>Answer</dt>
              <dd>{step.output.summary}</dd>
            </>
          )}
          {blocked.length > 0 && (
            <>
              <dt>Kept away from you</dt>
              <dd>{blocked.map(({ name, reason }) => `${name}: ${reason}`).join(' · ')}</dd>
            </>
          )}
        </dl>
      </details>
    </li>
  );
}
