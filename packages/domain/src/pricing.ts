const GST_PERCENT = 5;
const PLATFORM_FEE_PAISE = 200;
const DELIVERY_BASE_PAISE = 1000;
const DELIVERY_BASE_KM = 2;
const DELIVERY_PER_KM_PAISE = 300;
const DELIVERY_CAP_PAISE = 4000;

export interface BillLine {
  unitPricePaise: number;
  quantity: number;
}

export interface Bill {
  itemTotalPaise: number;
  gstPaise: number;
  deliveryFeePaise: number;
  platformFeePaise: number;
  totalPaise: number;
}

/** ₹10 for the first 2 km, then ₹3 per started km, capped at ₹40. */
export function deliveryFeePaise(distanceKm: number): number {
  const extraHundredths = Math.max(0, Math.round(distanceKm * 100) - DELIVERY_BASE_KM * 100);
  const extraKm = Math.ceil(extraHundredths / 100);
  return Math.min(DELIVERY_BASE_PAISE + extraKm * DELIVERY_PER_KM_PAISE, DELIVERY_CAP_PAISE);
}

export function computeBill(lines: readonly BillLine[], distanceKm: number): Bill {
  if (lines.length === 0) throw new RangeError('A bill needs at least one line');
  const itemTotalPaise = lines.reduce((sum, l) => sum + l.unitPricePaise * l.quantity, 0);
  const gstPaise = Math.round((itemTotalPaise * GST_PERCENT) / 100);
  const fee = deliveryFeePaise(distanceKm);
  return {
    itemTotalPaise,
    gstPaise,
    deliveryFeePaise: fee,
    platformFeePaise: PLATFORM_FEE_PAISE,
    totalPaise: itemTotalPaise + gstPaise + fee + PLATFORM_FEE_PAISE,
  };
}
