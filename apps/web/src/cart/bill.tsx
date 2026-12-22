import type { BillOut } from '@twiggy/schemas';
import { inr } from '../lib/format';

/** Every rupee, so the total is never a surprise. */
export function Bill({ bill }: { bill: BillOut }) {
  const rows = [
    ['Dishes', bill.item_total_inr],
    ['GST', bill.gst_inr],
    ['Delivery', bill.delivery_fee_inr],
    ['Platform fee', bill.platform_fee_inr],
  ] as const;
  return (
    <dl className="bill">
      {rows.map(([name, amount]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd className="money">{inr(amount)}</dd>
        </div>
      ))}
      <div className="bill-total">
        <dt>Total</dt>
        <dd key={bill.total_inr} className="money">
          {inr(bill.total_inr)}
        </dd>
      </div>
    </dl>
  );
}
