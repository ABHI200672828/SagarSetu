import React from 'react';
import type { Booking, Cargo, LegOptimizationResult } from '../shared/types';

const SEGMENT_COLORS = [
  '#0B1F3A', // Deep Navy
  '#0284C7', // Ocean Blue
  '#0D9488', // Teal
  '#2563EB', // Cobalt
  '#0891B2', // Sea Cyan
  '#D97706', // Warm Amber
];

interface CapacitySegment {
  id: string;
  label: string;
  owner: string;
  weightTonnes: number;
  volumeM3: number;
  status: string;
  color: string;
}

interface CapacityVisualizerProps {
  title: string;
  legResult: LegOptimizationResult;
  activeBookings: Booking[];
  allCargo: Cargo[];
}

export function CapacityVisualizer({
  title,
  legResult,
  activeBookings,
  allCargo,
}: CapacityVisualizerProps) {
  const cargoById = new Map(allCargo.map((c) => [c.id, c]));

  const segments: CapacitySegment[] = [];
  let colorIdx = 0;

  // Previously proposed/confirmed cargo on this leg
  for (const b of activeBookings) {
    if (b.leg !== legResult.leg || b.status === 'Rejected') continue;
    const c = cargoById.get(b.cargoId);
    segments.push({
      id: b.id,
      label: b.cargoName || c?.cargoName || 'Booked Cargo',
      owner: b.ownerName || c?.ownerName || 'Cargo Owner',
      weightTonnes: b.weightTonnes,
      volumeM3: b.volumeM3,
      status: b.status,
      color: SEGMENT_COLORS[colorIdx % SEGMENT_COLORS.length],
    });
    colorIdx++;
  }

  // Newly recommended cargo from optimizer
  for (const c of legResult.recommendedCargo) {
    segments.push({
      id: c.id,
      label: c.cargoName,
      owner: c.ownerName,
      weightTonnes: c.weightTonnes,
      volumeM3: c.volumeM3,
      status: 'Recommended',
      color: SEGMENT_COLORS[colorIdx % SEGMENT_COLORS.length],
    });
    colorIdx++;
  }

  const totalCap = Math.max(legResult.totalCapacityTonnes, 1);

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h3 className="font-display text-lg font-bold text-slate-900">{title}</h3>
          <p className="text-sm text-slate-500">
            {legResult.originPort} → {legResult.destinationPort} · {legResult.departureDate} to{' '}
            {legResult.arrivalDate}
          </p>
        </div>
        <div className="font-mono text-2xl font-bold text-[#0369A1] tabular-nums">
          {legResult.utilizationPct.toFixed(2)}% Utilised
        </div>
      </div>

      {/* 4-Metric Tabular Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-4 border-y border-slate-100">
        <div>
          <p className="text-xs text-slate-500">Total Capacity</p>
          <p className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
            {legResult.totalCapacityTonnes.toFixed(1)} t
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Allocated Cargo</p>
          <p className="mt-1 font-mono text-lg font-semibold text-[#0369A1] tabular-nums">
            {legResult.totalAllocatedTonnes.toFixed(1)} t
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Remaining Capacity</p>
          <p className="mt-1 font-mono text-lg font-semibold text-teal-700 tabular-nums">
            {legResult.remainingTonnes.toFixed(1)} t
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Volume Used</p>
          <p className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
            {legResult.totalAllocatedVolumeM3.toFixed(0)} / {legResult.totalVolumeM3.toFixed(0)} m³
          </p>
        </div>
      </div>

      {/* Stacked Color-Coded Capacity Bar */}
      <div className="space-y-2">
        <div
          className="w-full h-10 bg-slate-100 border border-slate-200 rounded-lg overflow-hidden flex"
          role="img"
          aria-label={`Vessel capacity bar showing ${legResult.utilizationPct.toFixed(2)}% allocated`}
        >
          {segments.map((seg) => {
            const widthPct = Math.min(100, (seg.weightTonnes / totalCap) * 100);
            return (
              <div
                key={seg.id}
                style={{ width: `${widthPct}%`, backgroundColor: seg.color }}
                title={`${seg.label} (${seg.owner}): ${seg.weightTonnes} t (${widthPct.toFixed(1)}%)`}
                className="h-full flex items-center justify-center px-1.5 text-white text-xs font-medium truncate border-r border-white/25 transition-all"
              >
                {widthPct >= 12 ? `${seg.label} (${seg.weightTonnes}t)` : ''}
              </div>
            );
          })}
          {legResult.remainingTonnes > 0 && (
            <div
              style={{ width: `${(legResult.remainingTonnes / totalCap) * 100}%` }}
              className="h-full flex items-center justify-center text-xs text-slate-500 font-mono truncate px-2"
            >
              {legResult.remainingTonnes / totalCap >= 0.1
                ? `${legResult.remainingTonnes.toFixed(0)}t free`
                : ''}
            </div>
          )}
        </div>

        {/* Segment Legend */}
        {segments.length > 0 ? (
          <div className="flex flex-wrap gap-x-6 gap-y-2 pt-2">
            {segments.map((seg) => (
              <div key={seg.id} className="flex items-center gap-2 text-xs text-slate-700">
                <span
                  className="w-3 h-3 rounded-sm shrink-0"
                  style={{ backgroundColor: seg.color }}
                  aria-hidden="true"
                />
                <span className="font-semibold text-slate-900">{seg.label}</span>
                <span className="text-slate-500">· {seg.owner}</span>
                <span className="font-mono text-slate-700 tabular-nums">
                  · {seg.weightTonnes} t ({((seg.weightTonnes / totalCap) * 100).toFixed(1)}%)
                </span>
                <span className="text-slate-500">· {seg.status}</span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-slate-500 pt-1">
            No cargo currently allocated on this leg.
          </p>
        )}
      </div>
    </div>
  );
}

interface RoundTripChartProps {
  outboundPct: number;
  returnPct: number;
  roundTripPct: number;
  outboundTonnes: number;
  returnTonnes: number;
  legCapacityTonnes: number;
}

export function RoundTripUtilizationChart({
  outboundPct,
  returnPct,
  roundTripPct,
  outboundTonnes,
  returnTonnes,
  legCapacityTonnes,
}: RoundTripChartProps) {
  const rows = [
    {
      label: 'Outbound Leg',
      pct: outboundPct,
      detail: `${outboundTonnes.toFixed(1)} / ${legCapacityTonnes.toFixed(1)} t`,
      color: 'bg-[#0369A1]',
    },
    {
      label: 'Return Leg',
      pct: returnPct,
      detail: `${returnTonnes.toFixed(1)} / ${legCapacityTonnes.toFixed(1)} t`,
      color: 'bg-teal-600',
    },
    {
      label: 'Round-Trip Average',
      pct: roundTripPct,
      detail: `${(outboundTonnes + returnTonnes).toFixed(1)} / ${(legCapacityTonnes * 2).toFixed(1)} t`,
      color: 'bg-[#0B1F3A]',
    },
  ];

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
      <h3 className="font-display text-lg font-bold text-slate-900">
        Round-Trip Utilisation Summary
      </h3>
      <div className="space-y-4">
        {rows.map((row) => (
          <div key={row.label} className="space-y-1.5">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium text-slate-800">{row.label}</span>
              <span className="font-mono text-slate-700 tabular-nums">
                {row.detail} · <strong className="text-slate-900">{row.pct.toFixed(2)}%</strong>
              </span>
            </div>
            <div className="w-full h-3 bg-slate-100 rounded-full overflow-hidden">
              <div
                className={`h-full ${row.color} rounded-full transition-all`}
                style={{ width: `${Math.min(100, row.pct)}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
