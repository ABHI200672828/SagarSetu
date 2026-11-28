import PDFDocument from 'pdfkit';
import regular from '@fontsource/noto-sans/files/noto-sans-latin-400-normal.woff?url';
import bold from '@fontsource/noto-sans/files/noto-sans-latin-700-normal.woff?url';
import devanagari from '@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-400-normal.woff?url';
import kannada from '@fontsource/noto-sans-kannada/files/noto-sans-kannada-kannada-400-normal.woff?url';
import malayalam from '@fontsource/noto-sans-malayalam/files/noto-sans-malayalam-malayalam-400-normal.woff?url';
import tamil from '@fontsource/noto-sans-tamil/files/noto-sans-tamil-tamil-400-normal.woff?url';
import { apiRequest } from './api';
import { writeBookingReceipt } from '../shared/bookingReceipt';
import type { Booking, Cargo, Vessel, Voyage } from '../shared/types';
import type { CoastalRecord } from '../shared/coastal';

// Older installations expose the authenticated booking data but lack the PDF endpoint.
export async function renderExistingBooking(bookingId: string, receiver: string): Promise<Blob> {
  const [network, consignments] = await Promise.all([
    apiRequest<{ bookings: Booking[]; cargo: Cargo[]; voyages: Voyage[]; vessels: Vessel[] }>('/api/network-state'),
    apiRequest<{ records: CoastalRecord[] }>('/api/coastal/consignments'),
  ]);
  const booking = network.bookings.find((item) => item.id === bookingId);
  // The API supplies payment status only to parties authorised to read this booking's freight.
  if (booking?.status !== 'Confirmed' || !booking.paymentStatus) {
    throw new Error('A receipt is available for your confirmed bookings.');
  }
  const cargo = network.cargo.find((item) => item.id === booking.cargoId);
  const voyage = network.voyages.find((item) => item.id === booking.voyageId);
  if (!cargo || !voyage) throw new Error('Cargo or sailing details are missing from this booking.');
  const carrier = network.vessels.find((vessel) => vessel.id === voyage.vesselId)?.operatorName ?? '';
  const details = { ...consignments.records.find((item) => item.id === bookingId)?.details };
  if (receiver) details.consignee = receiver;

  const fonts = await Promise.all(Object.entries({ regular, bold, devanagari, kannada, malayalam, tamil })
    .map(async ([name, url]) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error('Unable to load the receipt fonts. Please retry.');
      return { name, bytes: await response.arrayBuffer() };
    }));
  const doc = new PDFDocument({ size: 'A4', margin: 42, font: '' });
  for (const { name, bytes } of fonts) doc.registerFont(name, bytes);
  return new Promise((resolve, reject) => {
    const chunks: BlobPart[] = [];
    doc.on('data', (chunk: Uint8Array) => chunks.push(new Uint8Array(chunk)));
    doc.on('end', () => resolve(new Blob(chunks, { type: 'application/pdf' })));
    doc.on('error', reject);
    writeBookingReceipt(doc, booking, cargo, voyage, carrier, details);
  });
}
