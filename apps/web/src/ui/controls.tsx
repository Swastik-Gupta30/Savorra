import {
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
} from 'react';
import { Icon } from './icons';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  look?: 'primary' | 'plain' | 'quiet';
  /** Shows that the click was heard, and stops a second one. */
  busy?: boolean;
};

export function Button({
  look = 'plain',
  busy = false,
  className = '',
  children,
  disabled,
  ...props
}: ButtonProps) {
  return (
    <button
      type="button"
      className={`button button-${look} ${className}`}
      disabled={disabled === true || busy}
      aria-busy={busy || undefined}
      {...props}
    >
      {children}
    </button>
  );
}

type FieldProps = InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  hint?: ReactNode;
  error?: string | undefined;
  prefix?: string;
};

export function Field({ label, hint, error, prefix, ...props }: FieldProps) {
  const id = useId();
  const about = hint || error ? `${id}-about` : undefined;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="field-box">
        {prefix && <span aria-hidden="true">{prefix}</span>}
        <input
          id={id}
          aria-describedby={about}
          aria-invalid={error ? true : undefined}
          {...props}
        />
      </div>
      {about && (
        <p id={about} className={error ? 'field-error' : 'field-hint'}>
          {error ?? hint}
        </p>
      )}
    </div>
  );
}

/** A dialog in the browser's top layer, which handles focus, Escape and the page behind it. */
export function Dialog({
  open,
  onClose,
  label,
  className = '',
  children,
}: {
  open: boolean;
  onClose: () => void;
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (open && !dialog?.open) dialog?.showModal();
    if (!open && dialog?.open) dialog.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className={`dialog ${className}`}
      aria-label={label}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current) onClose(); // the area around the dialog
      }}
    >
      {open && children}
    </dialog>
  );
}

export function Confirm({
  open,
  title,
  children,
  yes,
  no = 'Go back',
  onYes,
  onClose,
  busy = false,
  risky = false,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  yes: string;
  no?: string;
  onYes: () => void;
  onClose: () => void;
  busy?: boolean;
  /** Saying yes gives up some safety, so the button that stands out is the other one. */
  risky?: boolean;
}) {
  return (
    <Dialog open={open} onClose={onClose} label={title} className="dialog-small">
      <div className="confirm">
        <h2>{title}</h2>
        <div className="confirm-body">{children}</div>
        <div className="confirm-actions">
          {risky && (
            <Button look="primary" onClick={onClose}>
              {no}
            </Button>
          )}
          <Button {...(!risky && { look: 'primary' })} onClick={onYes} busy={busy}>
            {yes}
          </Button>
          {!risky && <Button onClick={onClose}>{no}</Button>}
        </div>
      </div>
    </Dialog>
  );
}

export function Stepper({
  name,
  quantity,
  max,
  busy,
  onChange,
}: {
  name: string;
  quantity: number;
  max: number;
  busy: boolean;
  onChange: (quantity: number) => void;
}) {
  return (
    <div className="stepper" role="group" aria-label={`How many ${name}`}>
      <button
        type="button"
        onClick={() => onChange(quantity - 1)}
        disabled={busy}
        aria-label={quantity === 1 ? `Remove ${name}` : `One ${name} less`}
      >
        <Icon name={quantity === 1 ? 'close' : 'minus'} size={16} />
      </button>
      <output key={quantity} aria-live="polite">
        {quantity}
      </output>
      <button
        type="button"
        onClick={() => onChange(quantity + 1)}
        disabled={busy || quantity >= max}
        aria-label={`One more ${name}`}
      >
        <Icon name="plus" size={16} />
      </button>
    </div>
  );
}

/** Says what went wrong and, if it helps, offers to try again. */
export function Problem({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  return (
    <div className="problem" role="alert">
      <Icon name="warning" />
      <p>{children}</p>
      {onRetry && (
        <Button look="quiet" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

/** Text to paste somewhere else, such as a key or an address. */
export function CopyBox({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2_000);
    } catch {
      // Without clipboard access the text can still be selected by hand.
    }
  };
  return (
    <div className="copy-box">
      <pre tabIndex={0}>{text}</pre>
      <button type="button" onClick={() => void copy()} aria-label={`Copy the ${label}`}>
        <Icon name={copied ? 'check' : 'copy'} size={18} />
        <span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
      </button>
    </div>
  );
}
