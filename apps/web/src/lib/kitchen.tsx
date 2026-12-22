import type { CartOut, GuardrailOut, OrderOut } from '@twiggy/schemas';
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
import { api } from './api';

/** The cart and orders as the server has them, whoever changed them last. */
interface Kitchen {
  cart: CartOut | null;
  /** By order code. */
  orders: Readonly<Record<string, OrderOut>>;
  /** The latest refusal, for a moment after it happens. */
  stopped: GuardrailOut | null;
  putCart: (cart: CartOut) => void;
  putOrder: (order: OrderOut) => void;
  add: (dishId: string, options?: { replace?: boolean }) => Promise<void>;
  /** Zero takes the dish out. */
  setQuantity: (dishId: string, quantity: number) => Promise<void>;
  clear: () => Promise<void>;
  loadOrder: (code: string) => Promise<OrderOut>;
}

const KitchenContext = createContext<Kitchen | null>(null);

export const isFinished = (order: OrderOut): boolean =>
  order.status === 'DELIVERED' || order.status === 'CANCELLED';

export function KitchenProvider({ children }: { children: ReactNode }) {
  const [cart, setCart] = useState<CartOut | null>(null);
  const [orders, setOrders] = useState<Record<string, OrderOut>>({});
  const [stopped, setStopped] = useState<GuardrailOut | null>(null);
  const latest = useRef(orders);
  latest.current = orders;

  // An answer that was on its way when the cart changed again must not bring the old cart back.
  const putCart = useCallback((next: CartOut) => {
    setCart((now) =>
      now && now.cart_id === next.cart_id && now.version > next.version ? now : next,
    );
  }, []);
  const putOrder = useCallback((order: OrderOut) => {
    setOrders((all) => ({ ...all, [order.code]: order }));
  }, []);
  const loadOrder = useCallback(
    async (code: string) => {
      const order = await api.get<OrderOut>(`/orders/${encodeURIComponent(code)}`);
      putOrder(order);
      return order;
    },
    [putOrder],
  );

  // One stream carries everything that changes, from this tab, another one or an AI assistant.
  // It closes while the tab is hidden, so an idle tab costs nothing.
  useEffect(() => {
    let source: EventSource | null = null;
    const open = () => {
      if (source) return;
      source = new EventSource('/api/stream');
      const on = <T,>(event: string, handle: (data: T) => void) =>
        source?.addEventListener(event, (e) =>
          handle(JSON.parse((e as MessageEvent<string>).data) as T),
        );
      on('cart.updated', putCart);
      on('order.updated', putOrder);
      on('guardrail.triggered', setStopped);
    };
    const close = () => {
      source?.close();
      source = null;
    };
    const follow = () => {
      if (document.hidden) return close();
      open();
      // The stream starts with active orders. One that finished in the meantime isn't among them.
      for (const order of Object.values(latest.current))
        if (!isFinished(order)) loadOrder(order.code).catch(() => {});
    };
    follow();
    document.addEventListener('visibilitychange', follow);
    return () => {
      document.removeEventListener('visibilitychange', follow);
      close();
    };
  }, [putCart, putOrder, loadOrder]);

  useEffect(() => {
    if (!stopped) return;
    const timer = setTimeout(() => setStopped(null), 8_000);
    return () => clearTimeout(timer);
  }, [stopped]);

  const kitchen = useMemo<Kitchen>(
    () => ({
      cart,
      orders,
      stopped,
      putCart,
      putOrder,
      loadOrder,
      add: async (dishId, { replace = false } = {}) =>
        putCart(
          await api.post<CartOut>('/cart/items', {
            dish_id: dishId,
            ...(replace && { replace_cart: true }),
          }),
        ),
      setQuantity: async (dishId, quantity) =>
        putCart(await api.patch<CartOut>(`/cart/items/${dishId}`, { quantity })),
      clear: async () => putCart(await api.delete<CartOut>('/cart')),
    }),
    [cart, orders, stopped, putCart, putOrder, loadOrder],
  );
  return <KitchenContext value={kitchen}>{children}</KitchenContext>;
}

export function useKitchen(): Kitchen {
  const kitchen = use(KitchenContext);
  if (!kitchen) throw new Error('useKitchen needs a KitchenProvider');
  return kitchen;
}
