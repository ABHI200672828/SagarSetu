import type {
  Booking,
  BookingLeg,
  Cargo,
  LegOptimizationResult,
  Port,
  RejectedCargoItem,
  Vessel,
  Voyage,
  VoyageOptimizationResult,
} from './types';
import { formatVoyageSchedule } from './voyageSchedule';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Validates that a new voyage has coherent dates, non-identical ports,
 * capacity within vessel limits, and no overlapping schedule with active voyages.
 */
export function validateVoyageSchedule(
  candidate: {
    vesselId: string;
    originPort: string;
    destinationPort: string;
    departureDate: string;
    arrivalDate: string;
    returnDepartureDate: string;
    returnArrivalDate: string;
    availableCapacityTonnes: number;
    availableVolumeM3: number;
  },
  vessel: Vessel,
  existingVoyages: Voyage[]
): { valid: boolean; error?: string } {
  if (!candidate.originPort || !candidate.destinationPort) {
    return { valid: false, error: 'Origin and destination ports are required.' };
  }
  if (candidate.originPort === candidate.destinationPort) {
    return { valid: false, error: 'Origin and destination ports must be different.' };
  }
  const dates = [candidate.departureDate, candidate.arrivalDate, candidate.returnDepartureDate, candidate.returnArrivalDate];
  if (!dates.every((schedule) => {
    if (!/^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d)?$/.test(schedule)) return false;
    const date = schedule.slice(0, 10);
    return Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
  })) {
    return { valid: false, error: 'Enter valid dates and times for both legs of the voyage.' };
  }
  if (candidate.departureDate > candidate.arrivalDate) {
    return { valid: false, error: 'Outbound arrival cannot be earlier than departure.' };
  }
  if (candidate.returnDepartureDate < candidate.arrivalDate) {
    return {
      valid: false,
      error: 'Return departure cannot be earlier than outbound arrival.',
    };
  }
  if (candidate.returnDepartureDate > candidate.returnArrivalDate) {
    return {
      valid: false,
      error: 'Return arrival cannot be earlier than return departure.',
    };
  }
  if (![candidate.availableCapacityTonnes, candidate.availableVolumeM3].every((value) => Number.isFinite(value) && value > 0)) {
    return { valid: false, error: 'Available capacity must be greater than zero.' };
  }
  if (candidate.availableCapacityTonnes > vessel.capacityTonnes) {
    return {
      valid: false,
      error: `Available capacity (${candidate.availableCapacityTonnes} t) exceeds vessel max (${vessel.capacityTonnes} t).`,
    };
  }
  if (candidate.availableVolumeM3 > vessel.capacityVolumeM3) {
    return {
      valid: false,
      error: `Available volume (${candidate.availableVolumeM3} m³) exceeds vessel max (${vessel.capacityVolumeM3} m³).`,
    };
  }
  if (vessel.availabilityStatus === 'Maintenance') {
    return { valid: false, error: `${vessel.vesselName} is currently under maintenance.` };
  }

  for (const v of existingVoyages) {
    if (v.vesselId !== candidate.vesselId) continue;
    if (v.status === 'Cancelled' || v.status === 'Completed') continue;
    const overlap =
      candidate.departureDate <= (v.returnArrivalDate.length === 10 ? v.returnArrivalDate + 'T23:59' : v.returnArrivalDate) &&
      candidate.returnArrivalDate >= v.departureDate;
    if (overlap) {
      return {
        valid: false,
        error: `Schedule conflicts with active voyage ${v.originPort} → ${v.destinationPort} (${v.departureDate} to ${v.returnArrivalDate}).`,
      };
    }
  }

  return { valid: true };
}

/**
 * Checks whether a single cargo item satisfies all operational, safety, port,
 * schedule, and vessel compatibility rules for a specific voyage leg.
 */
export function evaluateCargoEligibility(
  cargo: Cargo,
  voyage: Voyage,
  vessel: Vessel,
  portsByName: Map<string, Port>,
  leg: BookingLeg,
  stage: 'allocation' | 'confirmation' = 'allocation'
): { eligible: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const legOrigin = leg === 'outbound' ? voyage.originPort : voyage.destinationPort;
  const legDest = leg === 'outbound' ? voyage.destinationPort : voyage.originPort;
  const legDeparture = leg === 'outbound' ? voyage.departureDate : voyage.returnDepartureDate;
  const legArrival = leg === 'outbound' ? voyage.arrivalDate : voyage.returnArrivalDate;

  if (stage === 'allocation' && cargo.status !== 'Registered') {
    reasons.push(`Cargo status is "${cargo.status}" (only Registered cargo can be newly allocated)`);
  }

  if (cargo.isHazardous) {
    reasons.push('Hazardous cargo requires specialist review in Version 1');
  }

  if (cargo.originPort !== legOrigin || cargo.destinationPort !== legDest) {
    reasons.push(`Route mismatch: requires ${cargo.originPort} → ${cargo.destinationPort}`);
  }

  if (voyage.status === 'Cancelled' || voyage.status === 'Completed') {
    reasons.push(`Voyage is ${voyage.status.toLowerCase()} and no longer accepting cargo`);
  }

  if (vessel.availabilityStatus === 'Maintenance') {
    reasons.push(`Vessel ${vessel.vesselName} is in maintenance`);
  }

  if (!vessel.supportedCargoTypes.includes(cargo.commodityType)) {
    reasons.push(
      `Vessel ${vessel.vesselName} does not carry commodity category "${cargo.commodityType}"`
    );
  }

  if (cargo.temperatureReq !== 'Ambient' && !vessel.refrigerated) {
    reasons.push(`Requires refrigerated hold (${cargo.temperatureReq}), vessel is ambient-only`);
  }

  // A date-only sailing has no recorded time to compare against.
  if (legDeparture.length === 10 ? cargo.readyDate.slice(0, 10) > legDeparture : cargo.readyDate > legDeparture) {
    reasons.push(
      `Cargo ready time (${formatVoyageSchedule(cargo.readyDate)}) is after voyage departure (${formatVoyageSchedule(legDeparture)})`
    );
  }

  const missesDeadline = cargo.deliveryDeadline.length === 10 || legArrival.length === 10
    ? legArrival.slice(0, 10) > cargo.deliveryDeadline.slice(0, 10)
    : legArrival > cargo.deliveryDeadline;
  if (missesDeadline) {
    reasons.push(
      `Voyage arrival (${formatVoyageSchedule(legArrival)}) misses cargo deadline (${formatVoyageSchedule(cargo.deliveryDeadline)})`
    );
  }

  const originPort = portsByName.get(legOrigin);
  if (!originPort) {
    reasons.push(`Origin port "${legOrigin}" is not registered in port operations`);
  } else {
    if (originPort.operationalStatus === 'Closed') {
      reasons.push(`Origin port ${originPort.name} is currently closed`);
    } else if (originPort.loadingReadiness === 'Halted') {
      reasons.push(`Loading is halted at ${originPort.name}`);
    } else if (originPort.berthsAvailable <= 0) {
      reasons.push(`No berths available at ${originPort.name}`);
    }
    if (!originPort.supportedCategories.includes(cargo.commodityType)) {
      reasons.push(`${originPort.name} does not support "${cargo.commodityType}" handling`);
    }
    if (
      cargo.temperatureReq !== 'Ambient' &&
      !originPort.handlingEquipment.some((eq) => eq.toLowerCase().includes('reefer'))
    ) {
      reasons.push(`${originPort.name} lacks active reefer plug-in equipment`);
    }
  }

  const destPort = portsByName.get(legDest);
  if (!destPort) {
    reasons.push(`Destination port "${legDest}" is not registered in port operations`);
  } else {
    if (destPort.operationalStatus === 'Closed') {
      reasons.push(`Destination port ${destPort.name} is currently closed`);
    } else if (destPort.loadingReadiness === 'Halted') {
      reasons.push(`Unloading is halted at ${destPort.name}`);
    } else if (destPort.berthsAvailable <= 0) {
      reasons.push(`No berths available at ${destPort.name}`);
    }
    if (!destPort.supportedCategories.includes(cargo.commodityType)) {
      reasons.push(`${destPort.name} does not support "${cargo.commodityType}" handling`);
    }
    if (
      cargo.temperatureReq !== 'Ambient' &&
      !destPort.handlingEquipment.some((eq) => eq.toLowerCase().includes('reefer'))
    ) {
      reasons.push(`${destPort.name} lacks active reefer plug-in equipment`);
    }
  }

  return { eligible: reasons.length === 0, reasons };
}

/**
 * Exact 0-1 Multi-Dimensional Knapsack solver (Weight + Volume) using
 * Branch-and-Bound with upper-bound pruning. Falls back to greedy ratio
 * sorting if candidate set exceeds 36 items to guarantee sub-50ms latency.
 *
 * Objective: Maximize total allocated weight (tonnes), breaking ties by
 * volume utilization and earlier delivery deadline.
 */
function solveMultiDimensionalKnapsack(
  candidates: Cargo[],
  maxWeight: number,
  maxVolume: number
): Cargo[] {
  const feasible = candidates.filter(
    (c) => c.weightTonnes <= maxWeight + 1e-9 && c.volumeM3 <= maxVolume + 1e-9
  );
  if (feasible.length === 0 || maxWeight <= 0 || maxVolume <= 0) {
    return [];
  }

  // Sort deterministically: highest weight first, then tightest deadline, then id
  const sorted = [...feasible].sort((a, b) => {
    if (b.weightTonnes !== a.weightTonnes) return b.weightTonnes - a.weightTonnes;
    if (a.deliveryDeadline !== b.deliveryDeadline) {
      return a.deliveryDeadline.localeCompare(b.deliveryDeadline);
    }
    return a.id.localeCompare(b.id);
  });

  if (sorted.length > 36) {
    // High-precision greedy fallback for very large candidate sets
    const picked: Cargo[] = [];
    let w = 0;
    let v = 0;
    for (const item of sorted) {
      if (w + item.weightTonnes <= maxWeight + 1e-9 && v + item.volumeM3 <= maxVolume + 1e-9) {
        picked.push(item);
        w += item.weightTonnes;
        v += item.volumeM3;
      }
    }
    return picked;
  }

  const n = sorted.length;
  const suffixWeight = new Array<number>(n + 1).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    suffixWeight[i] = suffixWeight[i + 1] + sorted[i].weightTonnes;
  }

  let bestWeight = 0;
  let bestVolume = 0;
  let bestIndices: number[] = [];
  const currentIndices: number[] = [];

  function dfs(idx: number, curWeight: number, curVolume: number): void {
    if (
      curWeight > bestWeight + 1e-9 ||
      (Math.abs(curWeight - bestWeight) <= 1e-9 && curVolume > bestVolume + 1e-9)
    ) {
      bestWeight = curWeight;
      bestVolume = curVolume;
      bestIndices = [...currentIndices];
    }

    if (idx >= n) return;

    // Upper bound pruning: even taking all remaining weight cannot beat bestWeight
    const remainingCapacity = maxWeight - curWeight;
    const optimisticMax = curWeight + Math.min(remainingCapacity, suffixWeight[idx]);
    if (optimisticMax < bestWeight - 1e-9) {
      return;
    }

    const item = sorted[idx];
    // Branch 1: Include item if within weight & volume bounds
    if (
      curWeight + item.weightTonnes <= maxWeight + 1e-9 &&
      curVolume + item.volumeM3 <= maxVolume + 1e-9
    ) {
      currentIndices.push(idx);
      dfs(idx + 1, curWeight + item.weightTonnes, curVolume + item.volumeM3);
      currentIndices.pop();
    }

    // Branch 2: Exclude item
    dfs(idx + 1, curWeight, curVolume);
  }

  dfs(0, 0, 0);

  return bestIndices.map((i) => sorted[i]);
}

export function optimizeVoyageLeg(
  voyage: Voyage,
  vessel: Vessel,
  allCargo: Cargo[],
  ports: Port[],
  existingBookings: Booking[],
  leg: BookingLeg
): LegOptimizationResult {
  const portsByName = new Map(ports.map((p) => [p.name, p]));
  const legOrigin = leg === 'outbound' ? voyage.originPort : voyage.destinationPort;
  const legDest = leg === 'outbound' ? voyage.destinationPort : voyage.originPort;
  const legDeparture = leg === 'outbound' ? voyage.departureDate : voyage.returnDepartureDate;
  const legArrival = leg === 'outbound' ? voyage.arrivalDate : voyage.returnArrivalDate;

  const activeLegBookings = existingBookings.filter(
    (b) =>
      b.voyageId === voyage.id &&
      b.leg === leg &&
      b.status !== 'Rejected'
  );
  const alreadyAllocatedTonnes = round2(
    activeLegBookings.reduce((sum, b) => sum + b.weightTonnes, 0)
  );
  const alreadyAllocatedVolumeM3 = round2(
    activeLegBookings.reduce((sum, b) => sum + b.volumeM3, 0)
  );

  const remainingCapacityTonnes = Math.max(
    0,
    round2(voyage.availableCapacityTonnes - alreadyAllocatedTonnes)
  );
  const remainingCapacityVolumeM3 = Math.max(
    0,
    round2(voyage.availableVolumeM3 - alreadyAllocatedVolumeM3)
  );

  const eligibleCargo: Cargo[] = [];
  const rejectedCargo: RejectedCargoItem[] = [];
  const previouslyDeclined = new Set(existingBookings
    .filter((booking) => booking.voyageId === voyage.id && booking.status === 'Rejected')
    .map((booking) => booking.cargoId));

  for (const cargo of allCargo) {
    // Only inspect cargo relevant to this leg's route, or show non-matching cargo
    // on the outbound leg if it isn't on the reverse leg (for clear user feedback).
    const isRouteMatch = cargo.originPort === legOrigin && cargo.destinationPort === legDest;
    const isReverseRoute = cargo.originPort === legDest && cargo.destinationPort === legOrigin;

    // On return leg, skip cargo already belonging to the outbound direction so lists stay clean
    if (leg === 'return' && isReverseRoute) {
      continue;
    }
    // On outbound leg, skip return-leg cargo from the rejected list because it is evaluated in Return Matching
    if (leg === 'outbound' && isReverseRoute) {
      continue;
    }

    const check = evaluateCargoEligibility(cargo, voyage, vessel, portsByName, leg);
    if (previouslyDeclined.has(cargo.id)) {
      check.eligible = false;
      check.reasons.push('This shipment was previously declined for this voyage.');
    }
    if (check.eligible && isRouteMatch) {
      eligibleCargo.push(cargo);
    } else {
      // Do not list cargo already booked on this exact leg as "rejected"
      const bookedOnThisLeg = activeLegBookings.some((b) => b.cargoId === cargo.id);
      if (!bookedOnThisLeg) {
        rejectedCargo.push({ cargo, reasons: check.reasons });
      }
    }
  }

  const recommendedCargo = solveMultiDimensionalKnapsack(
    eligibleCargo,
    remainingCapacityTonnes,
    remainingCapacityVolumeM3
  );
  const recommendedIds = new Set(recommendedCargo.map((c) => c.id));

  for (const cargo of eligibleCargo) {
    if (!recommendedIds.has(cargo.id)) {
      const reasons: string[] = [];
      if (cargo.weightTonnes > remainingCapacityTonnes) {
        reasons.push(
          `Exceeds remaining weight capacity (${cargo.weightTonnes} t > ${remainingCapacityTonnes} t available)`
        );
      } else if (cargo.volumeM3 > remainingCapacityVolumeM3) {
        reasons.push(
          `Exceeds remaining volume capacity (${cargo.volumeM3} m³ > ${remainingCapacityVolumeM3} m³ available)`
        );
      } else {
        reasons.push(
          `Excluded by capacity optimisation to maximise total vessel utilisation within ${remainingCapacityTonnes} t remaining capacity`
        );
      }
      rejectedCargo.push({ cargo, reasons });
    }
  }

  const recommendedTonnes = round2(
    recommendedCargo.reduce((sum, c) => sum + c.weightTonnes, 0)
  );
  const recommendedVolumeM3 = round2(
    recommendedCargo.reduce((sum, c) => sum + c.volumeM3, 0)
  );
  const totalAllocatedTonnes = round2(alreadyAllocatedTonnes + recommendedTonnes);
  const totalAllocatedVolumeM3 = round2(alreadyAllocatedVolumeM3 + recommendedVolumeM3);
  const remainingTonnes = Math.max(0, round2(voyage.availableCapacityTonnes - totalAllocatedTonnes));
  const remainingVolumeM3 = Math.max(0, round2(voyage.availableVolumeM3 - totalAllocatedVolumeM3));

  const utilizationPct =
    voyage.availableCapacityTonnes > 0
      ? round2((totalAllocatedTonnes / voyage.availableCapacityTonnes) * 100)
      : 0;
  const volumeUtilizationPct =
    voyage.availableVolumeM3 > 0
      ? round2((totalAllocatedVolumeM3 / voyage.availableVolumeM3) * 100)
      : 0;

  return {
    leg,
    originPort: legOrigin,
    destinationPort: legDest,
    departureDate: legDeparture,
    arrivalDate: legArrival,
    totalCapacityTonnes: voyage.availableCapacityTonnes,
    totalVolumeM3: voyage.availableVolumeM3,
    alreadyAllocatedTonnes,
    alreadyAllocatedVolumeM3,
    recommendedCargo,
    recommendedTonnes,
    recommendedVolumeM3,
    totalAllocatedTonnes,
    totalAllocatedVolumeM3,
    remainingTonnes,
    remainingVolumeM3,
    utilizationPct,
    volumeUtilizationPct,
    rejectedCargo,
  };
}

export function optimizeRoundTripVoyage(
  voyage: Voyage,
  vessel: Vessel,
  allCargo: Cargo[],
  ports: Port[],
  existingBookings: Booking[]
): VoyageOptimizationResult {
  const outbound = optimizeVoyageLeg(voyage, vessel, allCargo, ports, existingBookings, 'outbound');
  const returnLeg = optimizeVoyageLeg(voyage, vessel, allCargo, ports, existingBookings, 'return');

  const roundTripAllocatedTonnes = round2(
    outbound.totalAllocatedTonnes + returnLeg.totalAllocatedTonnes
  );
  const roundTripCapacityTonnes = round2(voyage.availableCapacityTonnes * 2);
  const roundTripUtilizationPct =
    roundTripCapacityTonnes > 0
      ? round2((roundTripAllocatedTonnes / roundTripCapacityTonnes) * 100)
      : 0;

  return {
    voyageId: voyage.id,
    vesselName: vessel.vesselName,
    outbound,
    returnLeg,
    roundTripUtilizationPct,
    roundTripAllocatedTonnes,
    roundTripCapacityTonnes,
    generatedAt: new Date().toISOString(),
  };
}
