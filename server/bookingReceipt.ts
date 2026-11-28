import { createRequire } from 'node:module';
import type { Response } from 'express';
import PDFDocument from 'pdfkit';
import type { AuthenticatedRequest } from './auth';
import { db, mapBooking, mapCargo, mapVoyage } from './db';
import { writeBookingReceipt } from '../src/shared/bookingReceipt';

const resolve = createRequire(import.meta.url).resolve;
const regular = resolve('@fontsource/noto-sans/files/noto-sans-latin-400-normal.woff');
const bold = resolve('@fontsource/noto-sans/files/noto-sans-latin-700-normal.woff');
const scriptFonts = [
  { name: 'devanagari', font: resolve('@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-400-normal.woff') },
  { name: 'malayalam', font: resolve('@fontsource/noto-sans-malayalam/files/noto-sans-malayalam-malayalam-400-normal.woff') },
  { name: 'kannada', font: resolve('@fontsource/noto-sans-kannada/files/noto-sans-kannada-kannada-400-normal.woff') },
  { name: 'tamil', font: resolve('@fontsource/noto-sans-tamil/files/noto-sans-tamil-tamil-400-normal.woff') },
];
export function sendBookingReceipt(req: AuthenticatedRequest, res: Response): void {
  const user = req.user!;
  const bookingRow = db.prepare('SELECT * FROM bookings WHERE id = ? AND (owner_id = ? OR operator_id = ?)')
    .get(req.params.id, user.id, user.id);
  if (!bookingRow) {
    res.status(404).json({ error: 'Booking not found.' });
    return;
  }
  const booking = mapBooking(bookingRow);
  if (booking.status !== 'Confirmed') {
    res.status(409).json({ error: 'A receipt is available when the booking is confirmed.' });
    return;
  }
  const receiver: unknown = req.body?.receiver ?? '';
  if (typeof receiver !== 'string' || receiver.trim().length > 120 || /[\x00-\x1f\x7f]/.test(receiver)) {
    res.status(400).json({ error: 'Enter a receiver name of up to 120 characters.' });
    return;
  }
  const cargoRow = db.prepare('SELECT * FROM cargo WHERE id = ?').get(booking.cargoId);
  const voyageRow = db.prepare('SELECT * FROM voyages WHERE id = ?').get(booking.voyageId);
  if (!cargoRow || !voyageRow) {
    res.status(409).json({ error: 'Cargo or sailing details are missing from this booking.' });
    return;
  }
  const carrier = db.prepare('SELECT name, organization FROM users WHERE id = ?').get(booking.operatorId);
  const instructions = db.prepare('SELECT details_json FROM coastal_consignments WHERE booking_id = ?').get(booking.id);
  const details = instructions ? JSON.parse(String(instructions.details_json)) as Record<string, string> : {};
  if (receiver.trim()) details.consignee = receiver.trim();
  const pdf = new PDFDocument({ size: 'A4', margin: 42 });
  pdf.registerFont('regular', regular).registerFont('bold', bold);
  for (const { name, font } of scriptFonts) pdf.registerFont(name, font);
  writeBookingReceipt(pdf, booking, mapCargo(cargoRow), mapVoyage(voyageRow),
    String(carrier?.organization || carrier?.name || ''), details);
  res.attachment(`sagar-setu-booking-${booking.id}.pdf`);
  pdf.on('error', (error) => res.destroy(error));
  pdf.pipe(res);
}
