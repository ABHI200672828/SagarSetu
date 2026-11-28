import { useEffect, useState, type FormEvent } from 'react';
import { Download, FileText, Share2 } from 'lucide-react';
import { downloadBookingReceipt } from '../lib/api';

const input = 'mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal';

export function BookingReceipt({ bookingId }: { bookingId: string }) {
  const [receiver, setReceiver] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [prepared, setPrepared] = useState<{ name: string; file: File } | null>(null);
  const name = receiver.trim();
  const filename = `sagar-setu-booking-${bookingId}.pdf`;
  const [supportsSharing] = useState(() => Boolean(window.isSecureContext && typeof navigator.share === 'function' &&
    navigator.canShare?.({ files: [new File(['%PDF-'], 'receipt.pdf', { type: 'application/pdf' })] })));
  const file = prepared?.name === name && prepared.file.name === filename ? prepared.file : null;

  // Prepare before the click so the share dialog retains the user's activation.
  useEffect(() => {
    if (!open || !supportsSharing) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const pdf = await downloadBookingReceipt(bookingId, name);
        if (active) setPrepared({ name, file: new File([pdf], filename, { type: 'application/pdf' }) });
      } catch {
        if (active) setError('Could not prepare the file for sharing. Select Download PDF to retry.');
      }
    }, 300);
    return () => { active = false; window.clearTimeout(timer); };
  }, [open, supportsSharing, bookingId, name, filename]);

  async function share() {
    if (!file) return;
    setSharing(true);
    setError('');
    try {
      await navigator.share({ files: [file], title: `Booking receipt ${bookingId}` });
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setError('File sharing is unavailable. Use Download PDF to save the receipt.');
      }
    } finally {
      setSharing(false);
    }
  }

  async function download(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError('');
    try {
      const pdf = file ?? await downloadBookingReceipt(bookingId, name);
      if (supportsSharing && !file) setPrepared({ name, file: new File([pdf], filename, { type: 'application/pdf' }) });
      const url = URL.createObjectURL(pdf);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to download the booking receipt.');
    } finally {
      setPending(false);
    }
  }

  return (
    <details className="rounded-xl border border-slate-200 bg-slate-50 text-left" onToggle={(event) => {
      setOpen(event.currentTarget.open);
      if (!event.currentTarget.open) { setPrepared(null); setError(''); }
    }}>
      <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-harbor">
        <FileText className="mr-1.5 inline size-4 text-tide" aria-hidden="true" /> Booking receipt
      </summary>
      <form onSubmit={download} className="space-y-3 border-t border-slate-200 px-4 py-3">
        <label className="block max-w-sm text-xs font-semibold text-slate-700">
          Receiver name (optional)
          <input className={input} disabled={pending || sharing} maxLength={120} value={receiver}
            onChange={(event) => { setReceiver(event.target.value); setError(''); }} />
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={pending || sharing} className="inline-flex items-center gap-1.5 rounded-lg bg-harbor px-3 py-2 text-xs font-semibold text-white hover:bg-[#17454e] disabled:opacity-50">
            <Download className="size-3.5" aria-hidden="true" /> {pending ? 'Preparing PDF…' : 'Download PDF'}
          </button>
          {supportsSharing && (
            <button type="button" disabled={!file || pending || sharing} onClick={() => void share()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-white px-3 py-2 text-xs font-semibold text-harbor hover:bg-teal-50 disabled:opacity-50">
              <Share2 className="size-3.5" aria-hidden="true" /> Share PDF
            </button>
          )}
        </div>
        {error && <p role="alert" className="text-xs font-semibold text-red-700">{error}</p>}
      </form>
    </details>
  );
}
