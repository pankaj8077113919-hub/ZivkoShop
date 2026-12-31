import { ZIVKO_COUPONS } from './zivkoCatalogEngine.ts';

export const UNSERVICEABLE_AREA_MESSAGE =
  'Yahan hamari delivery service nahi hai. Kripya Admin dwara set kiye gaye active PIN code ka hi delivery pata dalein.';

export const REMOTE_BUYER_GPS_NOTE =
  'Aap active delivery area se bahar hain — kripya apna sahi delivery pata manually darj karein.';

export interface PincodeCheckResult {
  pincode: string;
  serviceable: boolean;
  city: string;
  state: string;
  etaDays: number;
  deliveryFee: number;
  freeDeliveryAbove: number;
  codEligible: boolean;
  expressAvailable: boolean;
  message?: string;
}

const PINCODE_DIRECTORY: Record<string, { city: string; state: string; etaDays: number; express: boolean; cod: boolean }> = {
  '110': { city: 'New Delhi', state: 'Delhi', etaDays: 2, express: true, cod: true },
  '122': { city: 'Gurugram', state: 'Haryana', etaDays: 2, express: true, cod: true },
  '201': { city: 'Noida', state: 'Uttar Pradesh', etaDays: 2, express: true, cod: true },
  '302': { city: 'Jaipur', state: 'Rajasthan', etaDays: 3, express: true, cod: true },
  '380': { city: 'Ahmedabad', state: 'Gujarat', etaDays: 3, express: false, cod: true },
  '395': { city: 'Surat', state: 'Gujarat', etaDays: 3, express: false, cod: true },
  '400': { city: 'Mumbai', state: 'Maharashtra', etaDays: 2, express: true, cod: true },
  '411': { city: 'Pune', state: 'Maharashtra', etaDays: 2, express: true, cod: true },
  '500': { city: 'Hyderabad', state: 'Telangana', etaDays: 3, express: true, cod: true },
  '560': { city: 'Bengaluru', state: 'Karnataka', etaDays: 2, express: true, cod: true },
  '600': { city: 'Chennai', state: 'Tamil Nadu', etaDays: 3, express: true, cod: true },
  '700': { city: 'Kolkata', state: 'West Bengal', etaDays: 3, express: false, cod: true },
  '226': { city: 'Lucknow', state: 'Uttar Pradesh', etaDays: 4, express: false, cod: true },
  '800': { city: 'Patna', state: 'Bihar', etaDays: 4, express: false, cod: true },
};

export function evaluatePincodeServiceability(pincode: string, cartSubtotal = 0): PincodeCheckResult {
  const cleaned = pincode.trim();
  if (!/^\d{6}$/.test(cleaned)) {
    return {
      pincode: cleaned,
      serviceable: false,
      city: 'Unknown',
      state: '',
      etaDays: 0,
      deliveryFee: 0,
      freeDeliveryAbove: 499,
      codEligible: false,
      expressAvailable: false,
    };
  }

  // Block intentionally reserved test unserviceable range
  if (cleaned.startsWith('999')) {
    return {
      pincode: cleaned,
      serviceable: false,
      city: 'Remote Zone',
      state: '',
      etaDays: 0,
      deliveryFee: 0,
      freeDeliveryAbove: 499,
      codEligible: false,
      expressAvailable: false,
    };
  }

  const prefix3 = cleaned.slice(0, 3);
  const entry = PINCODE_DIRECTORY[prefix3];
  const freeDeliveryAbove = 499;
  const baseFee = cartSubtotal >= freeDeliveryAbove ? 0 : entry?.express ? 49 : 69;

  return {
    pincode: cleaned,
    serviceable: true,
    city: entry?.city ?? 'India Service Zone',
    state: entry?.state ?? '',
    etaDays: entry?.etaDays ?? 5,
    deliveryFee: baseFee,
    freeDeliveryAbove,
    codEligible: entry?.cod ?? true,
    expressAvailable: entry?.express ?? false,
  };
}

export function validateCouponCode(code: string, subtotal: number): {
  valid: boolean;
  code: string;
  discountAmount: number;
  message: string;
} {
  const normalized = code.trim().toUpperCase();
  if (!normalized) {
    return { valid: false, code: '', discountAmount: 0, message: 'Enter a coupon code.' };
  }
  const found = ZIVKO_COUPONS.find((c) => c.code === normalized);
  if (!found) {
    return { valid: false, code: normalized, discountAmount: 0, message: 'Coupon code not recognized.' };
  }
  if (subtotal < found.minOrder) {
    return {
      valid: false,
      code: normalized,
      discountAmount: 0,
      message: `Add ₹${(found.minOrder - subtotal).toLocaleString('en-IN')} more to unlock ${found.code}.`,
    };
  }
  const computed = Math.min(Math.round((subtotal * found.discountPct) / 100), found.maxDiscount);
  return {
    valid: true,
    code: found.code,
    discountAmount: computed,
    message: `Applied ${found.code} — saved ₹${computed.toLocaleString('en-IN')}.`,
  };
}

export function checkReturnEligibility72h(deliveredAtIso: string | undefined, serverNowIso: string): {
  eligible: boolean;
  hoursSinceDelivery: number;
  hoursRemaining: number;
  reason: string;
} {
  if (!deliveredAtIso) {
    return {
      eligible: false,
      hoursSinceDelivery: 0,
      hoursRemaining: 0,
      reason: 'Order has not been delivered yet.',
    };
  }
  const deliveredMs = Date.parse(deliveredAtIso);
  const nowMs = Date.parse(serverNowIso);
  const hours = Math.max(0, (nowMs - deliveredMs) / (1000 * 60 * 60));
  if (hours > 72) {
    return {
      eligible: false,
      hoursSinceDelivery: Math.round(hours * 10) / 10,
      hoursRemaining: 0,
      reason: 'The 72-hour (3-day) return and exchange window has closed.',
    };
  }
  return {
    eligible: true,
    hoursSinceDelivery: Math.round(hours * 10) / 10,
    hoursRemaining: Math.max(0, Math.round((72 - hours) * 10) / 10),
    reason: 'Eligible under ZivkoShop 3-day doorstep return & exchange policy.',
  };
}
