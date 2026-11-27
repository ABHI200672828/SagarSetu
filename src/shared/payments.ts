import type { PaymentMethodType, TemperatureRequirement } from './types';

export const UPI_LIMIT_INR = 100000;
export const COASTAL_FREIGHT_GST_RATE = 0.05;
export const MAX_QR_IMAGE_BYTES = 512 * 1024;
export const DEMO_UPI_ID = 'coastalexpress@sbi';

export interface FreightQuote {
  ratePerTonneInr: number;
  ratePerM3Inr: number;
  weightTonnes: number;
  volumeM3: number;
  weightChargeInr: number;
  volumeChargeInr: number;
  subtotalInr: number;
  gstInr: number;
  totalInr: number;
}

export function getFreightRatesInr(
  commodityType?: string,
  temperatureReq?: TemperatureRequirement
): { ratePerTonneInr: number; ratePerM3Inr: number } {
  if (
    commodityType === 'Frozen Seafood' ||
    temperatureReq === 'Frozen (-18C)' ||
    temperatureReq === 'Chilled (2-8C)'
  ) {
    return { ratePerTonneInr: 900, ratePerM3Inr: 200 };
  }
  if (commodityType === 'Machinery' || commodityType === 'Chemicals') {
    return { ratePerTonneInr: 700, ratePerM3Inr: 150 };
  }
  if (commodityType === 'Construction Materials') {
    return { ratePerTonneInr: 450, ratePerM3Inr: 90 };
  }
  if (commodityType === 'Spices') {
    return { ratePerTonneInr: 550, ratePerM3Inr: 110 };
  }
  return { ratePerTonneInr: 500, ratePerM3Inr: 100 };
}

export function calculateFreightAmountInr(params: {
  weightTonnes: number;
  volumeM3?: number;
  commodityType?: string;
  temperatureReq?: TemperatureRequirement;
}): FreightQuote {
  const safeWeight = Math.max(0, Number(params.weightTonnes) || 0);
  const safeVolume = Math.max(0, Number(params.volumeM3) || 0);
  const { ratePerTonneInr, ratePerM3Inr } = getFreightRatesInr(
    params.commodityType,
    params.temperatureReq
  );
  const weightChargeInr = Math.round(safeWeight * ratePerTonneInr);
  const volumeChargeInr = Math.round(safeVolume * ratePerM3Inr);
  const subtotalInr = weightChargeInr + volumeChargeInr;
  const gstInr = Math.round(subtotalInr * COASTAL_FREIGHT_GST_RATE);
  const totalInr = subtotalInr + gstInr;
  return {
    ratePerTonneInr,
    ratePerM3Inr,
    weightTonnes: safeWeight,
    volumeM3: safeVolume,
    weightChargeInr,
    volumeChargeInr,
    subtotalInr,
    gstInr,
    totalInr,
  };
}

export function isValidUpiId(upiId: string): boolean {
  return /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9.-]{2,32}$/.test(upiId.trim());
}

export function isValidIfsc(ifsc: string): boolean {
  return /^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc.trim().toUpperCase());
}

export function isValidUtrReference(reference: string): boolean {
  return /^[A-Za-z0-9-]{6,30}$/.test(reference.trim());
}

export function isSafeRasterQrDataUrl(value?: string | null): value is string {
  if (typeof value !== 'string') return false;
  return /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value.trim());
}

export function maskAccountNumber(input: string): string {
  const digits = input.replace(/[^0-9]/g, '');
  if (digits.length < 4) {
    throw new Error('Enter at least the last 4 digits of the bank account number.');
  }
  const last4 = digits.slice(-4);
  return `XXXX-XXXX-${last4}`;
}

export function buildUpiPaymentUri(params: {
  upiId: string;
  payeeName: string;
  amountInr: number;
  bookingId: string;
  cargoName?: string;
}): string {
  const cleanUpi = params.upiId.trim();
  if (!isValidUpiId(cleanUpi)) {
    throw new Error('Invalid UPI ID format.');
  }
  const cleanName = params.payeeName.trim().slice(0, 60) || 'Vessel Operator';
  const safeAmount = Math.max(1, Math.round((Number(params.amountInr) || 0) * 100) / 100);
  const note = `SagarSetu ${params.bookingId}${params.cargoName ? ` ${params.cargoName}` : ''}`
    .replace(/[^a-zA-Z0-9 -]/g, '')
    .trim()
    .slice(0, 50);

  const query = new URLSearchParams({
    pa: cleanUpi,
    pn: cleanName,
    am: safeAmount.toFixed(2),
    cu: 'INR',
    tn: note || params.bookingId,
  });

  return `upi://pay?${query.toString()}`;
}

export function recommendPaymentMethod(totalInr: number): {
  recommended: PaymentMethodType;
  title: string;
  reason: string;
} {
  if (totalInr <= UPI_LIMIT_INR) {
    return {
      recommended: 'UPI_QR',
      title: 'Suggested method: UPI',
      reason:
        'Pay using the booking QR code or your UPI app if your provider allows the full amount.',
    };
  }
  return {
    recommended: 'NEFT_RTGS',
    title: 'Suggested method: bank transfer',
    reason:
      'Use a bank transfer for larger freight payments. Check which transfer options your bank offers for this amount.',
  };
}

export function formatInr(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Math.round(amount || 0));
}
