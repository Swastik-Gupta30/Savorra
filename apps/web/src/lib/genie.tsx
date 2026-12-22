import type { ChatMessage, ConversationOut } from '@twiggy/schemas';
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { api, messageOf, request } from './api';
import { useKitchen } from './kitchen';
import { applyChunk, chunksOf, newTurn, turnsFrom, type SavedMessage, type Turn } from './turns';

interface Genie {
  turns: readonly Turn[];
  busy: boolean;
  /** An earlier chat is being loaded. */
  loading: boolean;
  conversationId: string | null;
  say: (text: string) => void;
  act: (type: 'confirm' | 'confirm_high_value' | 'reject', confirmationId: string) => void;
  retry: () => void;
  open: (id: string) => Promise<void>;
  startOver: () => void;
}

const GenieContext = createContext<Genie | null>(null);
/** Reloading the page keeps the chat. A new tab starts a new one. */
const REMEMBER = 'twiggy:conversation';

export function GenieProvider({ children }: { children: ReactNode }) {
  const { putCart, putOrder } = useKitchen();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const current = useRef({ busy: false, conversationId: null as string | null, chat: 0 });

  const remember = useCallback((id: string | null) => {
    current.current.conversationId = id;
    setConversationId(id);
    if (id === null) sessionStorage.removeItem(REMEMBER);
    else sessionStorage.setItem(REMEMBER, id);
  }, []);

  const send = useCallback(
    async (message: ChatMessage) => {
      if (current.current.busy) return;
      current.current.busy = true;
      setBusy(true);
      const { chat } = current.current;
      const id = crypto.randomUUID();
      setTurns((all) => [...all, newTurn(id, message)]);
      // Opening another chat meanwhile leaves this reply to finish on the server.
      const change = (update: (turn: Turn) => Turn) => {
        if (current.current.chat !== chat) return;
        setTurns((all) => all.map((turn) => (turn.id === id ? update(turn) : turn)));
      };
      try {
        const { conversationId: conversation } = current.current;
        const res = await request('POST', '/chat', {
          ...(conversation && { conversation_id: conversation }),
          message,
        });
        if (!res.body) throw new Error('No reply');
        let finished = false;
        for await (const chunk of chunksOf(res.body)) {
          if (chunk.type === 'start' && current.current.chat === chat)
            remember((chunk.messageMetadata as { conversation_id: string }).conversation_id);
          finished ||= chunk.type === 'finish' || chunk.type === 'error';
          change((turn) => {
            const next = applyChunk(turn, chunk);
            return next;
          });
          if (chunk.type === 'data-cart') putCart(chunk.data as never);
          if (chunk.type === 'data-order') putOrder(chunk.data as never);
        }
        if (!finished)
          change((turn) => ({
            ...turn,
            status: 'done',
            error:
              'The connection dropped before Genie finished. Nothing is ordered without your yes.',
          }));
      } catch (error) {
        change((turn) => ({ ...turn, status: 'done', error: messageOf(error) }));
      } finally {
        current.current.busy = false;
        setBusy(false);
      }
    },
    [putCart, putOrder, remember],
  );

  const open = useCallback(
    async (id: string) => {
      current.current.chat += 1;
      const { chat } = current.current;
      setLoading(true);
      try {
        const saved = await api.get<ConversationOut & { messages: SavedMessage[] }>(
          `/conversations/${id}`,
        );
        if (current.current.chat !== chat) return;
        remember(id);
        setTurns(turnsFrom(saved.messages));
      } catch {
        // It may have been deleted. An empty page is a fine place to start again.
        if (current.current.chat === chat) remember(null);
      } finally {
        if (current.current.chat === chat) setLoading(false);
      }
    },
    [remember],
  );

  useEffect(() => {
    const id = sessionStorage.getItem(REMEMBER);
    if (id) void open(id);
  }, [open]);

  const genie = useMemo<Genie>(
    () => ({
      turns,
      busy,
      loading,
      conversationId,
      say: (text) => void send({ text }),
      act: (type, confirmation_id) => void send({ action: { type, confirmation_id } }),
      retry: () => {
        const last = turns.at(-1);
        if (!last || busy) return;
        setTurns(turns.slice(0, -1));
        void send(last.message);
      },
      open,
      startOver: () => {
        current.current.chat += 1;
        remember(null);
        setTurns([]);
        setLoading(false);
      },
    }),
    [turns, busy, loading, conversationId, send, open, remember],
  );
  return <GenieContext value={genie}>{children}</GenieContext>;
}

export function useGenie(): Genie {
  const genie = use(GenieContext);
  if (!genie) throw new Error('useGenie needs a GenieProvider');
  return genie;
}
