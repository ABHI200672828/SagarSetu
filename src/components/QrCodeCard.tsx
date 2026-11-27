import React, { useMemo } from 'react';
import QRCode from 'qrcode';
import { formatInr, isSafeRasterQrDataUrl } from '../shared/payments';

interface QrCodeCardProps {
  upiUri: string;
  payeeName: string;
  upiId: string;
  amountInr?: number;
  caption?: string;
  customQrDataUrl?: string | null;
}

export function QrCodeCard({
  upiUri,
  payeeName,
  upiId,
  amountInr,
  caption,
  customQrDataUrl,
}: QrCodeCardProps) {
  const safeCustomQr = isSafeRasterQrDataUrl(customQrDataUrl) ? customQrDataUrl : null;

  const qrMatrix = useMemo(() => {
    if (safeCustomQr) {
      return { size: 0, cells: [], error: false };
    }
    try {
      const qr = QRCode.create(upiUri, { errorCorrectionLevel: 'M' });
      const size = qr.modules.size;
      const cells: Array<{ x: number; y: number }> = [];
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          if (qr.modules.get(y, x)) {
            cells.push({ x, y });
          }
        }
      }
      return { size, cells, error: false };
    } catch {
      return { size: 0, cells: [], error: true };
    }
  }, [upiUri, safeCustomQr]);

  if (!safeCustomQr && (qrMatrix.error || qrMatrix.size === 0)) {
    return (
      <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900">
        Enter a valid UPI ID or upload your QR code image to preview.
      </div>
    );
  }

  const quietZone = 4;
  const viewBoxSize = qrMatrix.size + quietZone * 2;

  return (
    <div className="inline-flex flex-col items-center p-4 bg-white border border-slate-200 rounded-xl shadow-xs">
      {safeCustomQr ? (
        <img
          src={safeCustomQr}
          alt={`Uploaded payment QR code for ${payeeName}`}
          className="w-40 h-40 object-contain bg-white rounded border border-slate-100"
        />
      ) : (
        <svg
          role="img"
          aria-label={`UPI Payment QR code for ${payeeName}`}
          viewBox={`0 0 ${viewBoxSize} ${viewBoxSize}`}
          shapeRendering="crispEdges"
          className="w-40 h-40 bg-white rounded"
        >
          <rect width={viewBoxSize} height={viewBoxSize} fill="#ffffff" />
          {qrMatrix.cells.map((cell) => (
            <rect
              key={`${cell.x}-${cell.y}`}
              x={cell.x + quietZone}
              y={cell.y + quietZone}
              width={1}
              height={1}
              fill="#0B1F3A"
            />
          ))}
        </svg>
      )}
      <div className="mt-3 text-center space-y-0.5">
        <p className="text-xs font-semibold text-slate-900">{payeeName}</p>
        <p className="text-xs font-mono text-[#0369A1]">{upiId}</p>
        {typeof amountInr === 'number' && amountInr > 0 && (
          <p className="text-sm font-mono font-bold text-slate-900 tabular-nums pt-0.5">
            {formatInr(amountInr)}
          </p>
        )}
        {caption && <p className="text-[11px] text-slate-500">{caption}</p>}
      </div>
    </div>
  );
}
