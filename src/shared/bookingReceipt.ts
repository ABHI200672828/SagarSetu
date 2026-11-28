import { consignmentFields, isCoastalFieldVisible } from './coastal';
import { formatVoyageSchedule } from './voyageSchedule';
import type { Booking, Cargo, Voyage } from './types';

const scriptFonts = [
  { script: /\p{Script=Devanagari}/u, font: 'devanagari' },
  { script: /\p{Script=Malayalam}/u, font: 'malayalam' },
  { script: /\p{Script=Kannada}/u, font: 'kannada' },
  { script: /\p{Script=Tamil}/u, font: 'tamil' },
];
const localTime = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
});
const amount = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', currencyDisplay: 'code' });

export function writeBookingReceipt(doc: PDFKit.PDFDocument, booking: Booking, cargo: Cargo, voyage: Voyage, carrier: string, details: Record<string, string>) {
  doc.info.Title = `Booking receipt ${booking.id}`;
  doc.info.Author = 'Sagar Setu';

  function field(label: string, value: string | undefined) {
    if (!value) return;
    if (doc.y > doc.page.height - doc.page.margins.bottom - 54) doc.addPage();
    doc.font('bold').fontSize(9).fillColor('#35655e').text(label);
    const runs: { font: string; text: string }[] = [];
    for (const char of value) {
      const previous = runs.at(-1);
      const font = scriptFonts.find(({ script }) => script.test(char))?.font ??
        (/^[\s\u200c\u200d]$/u.test(char) ? previous?.font : undefined) ?? 'regular';
      if (previous?.font === font) previous.text += char;
      else runs.push({ font, text: char });
    }
    runs.forEach(({ font, text }, index) => {
      doc.font(font).fontSize(10).fillColor('#102e36').text(text, { continued: index < runs.length - 1 });
    });
    doc.moveDown(0.33);
  }

  function heading(title: string) {
    if (doc.y > doc.page.height - doc.page.margins.bottom - 76) doc.addPage();
    doc.moveDown(0.4);
    doc.font('bold').fontSize(14).fillColor('#102e36').text(title);
    doc.moveDown(0.35);
  }

  doc.rect(0, 0, doc.page.width, 115).fill('#103238');
  doc.font('bold').fontSize(11).fillColor('#cef186').text('SAGAR SETU', 42, 30);
  doc.font('bold').fontSize(25).fillColor('#ffffff').text('Cargo booking receipt', 42, 49);
  doc.font('regular').fontSize(11).fillColor('#e2f5f2').text(`${booking.id}  /  Confirmed booking`, 42, 87);
  doc.y = 132;

  field('Shipper', details.consignor || cargo.ownerName);
  field('Receiver', details.consignee);
  field('Carrier', carrier);
  field('Booking created', `${localTime.format(new Date(booking.createdAt))} IST`);

  heading('Cargo and sailing');
  field('Cargo', cargo.cargoName);
  field('Commodity', cargo.commodityType);
  field('Booked weight and volume', `${booking.weightTonnes} t / ${booking.volumeM3} m³`);
  field('Temperature requirement', cargo.temperatureReq);
  field('Hazardous cargo declared', cargo.isHazardous ? 'Yes' : 'No');
  field('Special handling', cargo.specialHandling);
  const returning = booking.leg === 'return';
  field('Vessel and leg', `${voyage.vesselName} / ${returning ? 'Return' : 'Outbound'}`);
  field('Voyage reference', voyage.id);
  field('Origin and destination', `${cargo.originPort} to ${cargo.destinationPort}`);
  field('Scheduled departure', formatVoyageSchedule(returning ? voyage.returnDepartureDate : voyage.departureDate));
  field('Scheduled arrival', formatVoyageSchedule(returning ? voyage.returnArrivalDate : voyage.arrivalDate));
  field('Cargo ready', formatVoyageSchedule(cargo.readyDate));
  field('Delivery deadline', formatVoyageSchedule(cargo.deliveryDeadline));

  const fields = consignmentFields.filter((item) => !['consignor', 'consignee'].includes(item.id) &&
    details[item.id] && isCoastalFieldVisible(item, details));
  if (fields.length) {
    heading('Shipping details');
    for (const item of fields) field(item.label, details[item.id]);
  }

  heading('Freight');
  if (booking.freightAmountInr) field('Amount', amount.format(booking.freightAmountInr));
  field('Payment status', booking.paymentStatus === 'Submitted' ? 'Awaiting verification' : booking.paymentStatus);
  field('Payment ID / UTR', booking.paymentReference ?? undefined);
  if (booking.paidAt) field('Payment confirmed', `${localTime.format(new Date(booking.paidAt))} IST`);
  doc.end();
}
