import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUpiPaymentUri,
  calculateFreightAmountInr,
  isSafeRasterQrDataUrl,
  isValidIfsc,
  isValidUpiId,
  isValidUtrReference,
  maskAccountNumber,
  recommendPaymentMethod,
} from './payments';

test('freight quote combines weight charge, volume charge, and 5% GST', () => {
  const rice = calculateFreightAmountInr({
    weightTonnes: 120,
    volumeM3: 240,
    commodityType: 'Rice & Grains',
    temperatureReq: 'Ambient',
  });
  assert.equal(rice.ratePerTonneInr, 500);
  assert.equal(rice.ratePerM3Inr, 100);
  assert.equal(rice.weightChargeInr, 60000);
  assert.equal(rice.volumeChargeInr, 24000);
  assert.equal(rice.subtotalInr, 84000);
  assert.equal(rice.gstInr, 4200);
  assert.equal(rice.totalInr, 88200);

  const prawns = calculateFreightAmountInr({
    weightTonnes: 85,
    volumeM3: 180,
    commodityType: 'Frozen Seafood',
    temperatureReq: 'Frozen (-18C)',
  });
  assert.equal(prawns.weightChargeInr, 76500);
  assert.equal(prawns.volumeChargeInr, 36000);
  assert.equal(prawns.subtotalInr, 112500);
  assert.equal(prawns.gstInr, 5625);
  assert.equal(prawns.totalInr, 118125);
});

test('payment recommendation picks UPI QR up to ₹1L and NEFT/RTGS above ₹1L', () => {
  assert.equal(recommendPaymentMethod(88200).recommended, 'UPI_QR');
  assert.equal(recommendPaymentMethod(118125).recommended, 'NEFT_RTGS');
});

test('buildUpiPaymentUri encodes exact payee, amount, currency, and booking note', () => {
  const uri = buildUpiPaymentUri({
    upiId: 'coastalexpress@sbi',
    payeeName: 'Coastal Express Shipping',
    amountInr: 88200,
    bookingId: 'bkg-12345678',
    cargoName: 'Basmati Rice',
  });
  assert.ok(uri.startsWith('upi://pay?'));
  assert.ok(uri.includes('pa=coastalexpress%40sbi'));
  assert.ok(uri.includes('am=88200.00'));
  assert.ok(uri.includes('cu=INR'));
  assert.ok(uri.includes('bkg-12345678'));
});

test('UPI ID, IFSC, UTR, account masking, and raster QR URL validation enforce strict formats', () => {
  assert.equal(isValidUpiId('coastalexpress@sbi'), true);
  assert.equal(isValidUpiId('bad upi'), false);
  assert.equal(isValidIfsc('SBIN0004821'), true);
  assert.equal(isValidIfsc('INVALID'), false);
  assert.equal(isValidUtrReference('UTR412987654321'), true);
  assert.equal(isValidUtrReference('123'), false);
  assert.equal(maskAccountNumber('329100044821'), 'XXXX-XXXX-4821');
  assert.equal(isSafeRasterQrDataUrl('data:image/png;base64,iVBORw0KGgo='), true);
  assert.equal(isSafeRasterQrDataUrl('data:image/svg+xml;base64,PHN2Zz4='), false);
  assert.equal(isSafeRasterQrDataUrl('javascript:alert(1)'), false);
});
