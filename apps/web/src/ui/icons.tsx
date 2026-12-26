// A small set drawn for this app: square ends and one weight, to sit well next to Anek.
const PATHS = {
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  close: 'M6 6l12 12M18 6L6 18',
  check: 'M4.5 12.5l5 5 10-11',
  up: 'M12 20V5M5.5 11.5L12 5l6.5 6.5',
  mic: 'M12 3.5a3 3 0 013 3v5a3 3 0 01-6 0v-5a3 3 0 013-3zM5.5 11.5a6.5 6.5 0 0013 0M12 18v3',
  sound: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9a4 4 0 010 6M18 6.5a7.5 7.5 0 010 11',
  mute: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4zM16 9.5l5 5M21 9.5l-5 5',
  square: 'M6.5 6.5h11v11h-11z',
  back: 'M20 12H5M11 5.5L4.5 12l6.5 6.5',
  down: 'M6 9.5l6 6 6-6',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  warning: 'M12 4L2.5 20.5h19zM12 10v5M12 17.5v.5',
  bag: 'M5 8h14l1 12.5H4zM8.5 10V7a3.5 3.5 0 017 0v3',
  chats: 'M4 5h16v11H11l-5 4v-4H4z',
  pin: 'M12 21s-7-6.2-7-11.5a7 7 0 0114 0C19 14.8 12 21 12 21zM12 12a2.5 2.5 0 100-5 2.5 2.5 0 000 5z',
  stop: 'M8 3.5h8l4.5 4.5v8L16 20.5H8L3.5 16V8zM7.5 12h9',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
