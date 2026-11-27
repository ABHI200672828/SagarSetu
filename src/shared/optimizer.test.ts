import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateCargoEligibility, optimizeRoundTripVoyage, validateVoyageSchedule } from './optimizer';
import { isScheduleDateTime } from './voyageSchedule';
import type { Cargo, Port, Vessel, Voyage } from './types';

const mangaluruPort: Port = {
  id: 'port-nmpt',
  name: 'New Mangalore Port',
  code: 'INIXE',
  state: 'Karnataka',
  operationalStatus: 'Open',
  supportedCategories: ['Rice & Grains', 'Textiles', 'Machinery', 'Spices', 'Coir & Rubber', 'General Cargo'],
  handlingEquipment: ['Container Gantry', 'Palletized Forklift', 'Heavy Lift Crane', 'Bulk Bag Conveyor'],
  berthsAvailable: 4,
  totalBerths: 6,
  loadingReadiness: 'Ready',
  updatedAt: '2026-11-20T00:00:00Z',
};

const cochinPort: Port = {
  id: 'port-cochin',
  name: 'Cochin Port',
  code: 'INCOK',
  state: 'Kerala',
  operationalStatus: 'Open',
  supportedCategories: ['Rice & Grains', 'Textiles', 'Machinery', 'Spices', 'Coir & Rubber', 'Frozen Seafood', 'General Cargo'],
  handlingEquipment: ['Container Gantry', 'Palletized Forklift', 'Heavy Lift Crane', 'Reefer Plug-In'],
  berthsAvailable: 5,
  totalBerths: 8,
  loadingReadiness: 'Ready',
  updatedAt: '2026-11-20T00:00:00Z',
};

const mvCoastalExpress: Vessel = {
  id: 'vessel-coastal-express',
  operatorId: 'op-1',
  operatorName: 'Coastal Express Lines',
  vesselName: 'MV Coastal Express',
  vesselType: 'Coastal Feeder',
  capacityTonnes: 300,
  capacityVolumeM3: 900,
  supportedCargoTypes: ['Rice & Grains', 'Textiles', 'Machinery', 'Spices', 'Coir & Rubber', 'General Cargo'],
  refrigerated: false,
  handlingCapabilities: ['Container Gantry', 'Palletized Forklift', 'Heavy Lift Crane', 'Bulk Bag Conveyor'],
  homePort: 'New Mangalore Port',
  availabilityStatus: 'Available',
  createdAt: '2026-11-20T00:00:00Z',
};

const demoVoyage: Voyage = {
  id: 'voyage-demo-1',
  vesselId: mvCoastalExpress.id,
  vesselName: mvCoastalExpress.vesselName,
  operatorId: 'op-1',
  originPort: 'New Mangalore Port',
  destinationPort: 'Cochin Port',
  departureDate: '2026-12-01',
  arrivalDate: '2026-12-03',
  returnDepartureDate: '2026-12-04',
  returnArrivalDate: '2026-12-06',
  availableCapacityTonnes: 300,
  availableVolumeM3: 900,
  allocatedTonnes: 0,
  allocatedVolumeM3: 0,
  returnAllocatedTonnes: 0,
  returnAllocatedVolumeM3: 0,
  status: 'Planned',
  createdAt: '2026-11-20T00:00:00Z',
};

function makeCargo(overrides: Partial<Cargo>): Cargo {
  return {
    id: 'cargo-x',
    ownerId: 'owner-1',
    ownerName: 'Business',
    cargoName: 'Cargo',
    commodityType: 'Rice & Grains',
    weightTonnes: 50,
    volumeM3: 100,
    originPort: 'New Mangalore Port',
    destinationPort: 'Cochin Port',
    readyDate: '2026-11-28',
    deliveryDeadline: '2026-12-08',
    temperatureReq: 'Ambient',
    isHazardous: false,
    specialHandling: '',
    status: 'Registered',
    createdAt: '2026-11-20T00:00:00Z',
    ...overrides,
  };
}

test('Cargo readiness and deadlines use sailing times when available', () => {
  const voyage = { ...demoVoyage, departureDate: '2026-12-01T09:00', arrivalDate: '2026-12-03T18:00' };
  const ports = new Map([mangaluruPort, cochinPort].map((port) => [port.name, port]));
  const eligible = (cargo: Partial<Cargo>) =>
    evaluateCargoEligibility(makeCargo(cargo), voyage, mvCoastalExpress, ports, 'outbound').eligible;

  assert.equal(eligible({ readyDate: '2026-12-01T09:00', deliveryDeadline: '2026-12-03T18:00' }), true);
  assert.equal(eligible({ readyDate: '2026-12-01T09:01' }), false);
  assert.equal(eligible({ deliveryDeadline: '2026-12-03T17:59' }), false);
  assert.equal(eligible({ readyDate: '2026-12-01', deliveryDeadline: '2026-12-03' }), true);
});

test('Schedule inputs require a real calendar date and a minute-precision time', () => {
  assert.equal(isScheduleDateTime('2028-02-29T00:00'), true);
  for (const invalid of ['2026-12-01', '2026-02-29T12:00', '2026-12-01T24:00', '2026-12-01T09:60']) {
    assert.equal(isScheduleDateTime(invalid), false);
  }
});

test('SANKALP demonstration scenario calculates 86.67% outbound, 60% return, and 73.33% round-trip', () => {
  const cargoList: Cargo[] = [
    makeCargo({ id: 'c1', ownerName: 'Business A', cargoName: 'Rice', commodityType: 'Rice & Grains', weightTonnes: 120, volumeM3: 240 }),
    makeCargo({ id: 'c2', ownerName: 'Business B', cargoName: 'Textiles', commodityType: 'Textiles', weightTonnes: 80, volumeM3: 210 }),
    makeCargo({ id: 'c3', ownerName: 'Business C', cargoName: 'Machinery', commodityType: 'Machinery', weightTonnes: 60, volumeM3: 140 }),
    // Incompatible outbound items
    makeCargo({ id: 'c4', ownerName: 'ChemCorp', cargoName: 'Industrial Solvents', commodityType: 'Chemicals', weightTonnes: 35, volumeM3: 70, isHazardous: true }),
    makeCargo({ id: 'c5', ownerName: 'SeaHarvest', cargoName: 'Frozen Prawns', commodityType: 'Frozen Seafood', weightTonnes: 45, volumeM3: 95, temperatureReq: 'Frozen (-18C)' }),
    makeCargo({ id: 'c6', ownerName: 'LateTrade', cargoName: 'Timber Crates', commodityType: 'General Cargo', weightTonnes: 40, volumeM3: 90, readyDate: '2026-12-05' }),
    // Return cargo: Kochi -> Mangaluru = 180t
    makeCargo({
      id: 'c7',
      ownerName: 'Kerala Spices Co.',
      cargoName: 'Malabar Black Pepper',
      commodityType: 'Spices',
      weightTonnes: 100,
      volumeM3: 220,
      originPort: 'Cochin Port',
      destinationPort: 'New Mangalore Port',
      readyDate: '2026-12-02',
      deliveryDeadline: '2026-12-09',
    }),
    makeCargo({
      id: 'c8',
      ownerName: 'Travancore Coir',
      cargoName: 'Coir & Natural Rubber',
      commodityType: 'Coir & Rubber',
      weightTonnes: 80,
      volumeM3: 190,
      originPort: 'Cochin Port',
      destinationPort: 'New Mangalore Port',
      readyDate: '2026-12-03',
      deliveryDeadline: '2026-12-10',
    }),
  ];

  const result = optimizeRoundTripVoyage(demoVoyage, mvCoastalExpress, cargoList, [mangaluruPort, cochinPort], []);

  assert.equal(result.outbound.totalAllocatedTonnes, 260);
  assert.equal(result.outbound.remainingTonnes, 40);
  assert.equal(result.outbound.utilizationPct, 86.67);
  assert.equal(result.outbound.recommendedCargo.length, 3);
  assert.equal(result.outbound.rejectedCargo.length, 3);

  assert.equal(result.returnLeg.totalAllocatedTonnes, 180);
  assert.equal(result.returnLeg.utilizationPct, 60);
  assert.equal(result.roundTripUtilizationPct, 73.33);
});

test('Knapsack solver picks higher-weight combination when items compete for capacity', () => {
  const competing: Cargo[] = [
    makeCargo({ id: 'k1', cargoName: 'Heavy A', weightTonnes: 190, volumeM3: 200 }),
    makeCargo({ id: 'k2', cargoName: 'Batch B', weightTonnes: 150, volumeM3: 200 }),
    makeCargo({ id: 'k3', cargoName: 'Batch C', weightTonnes: 140, volumeM3: 200 }),
  ];
  const result = optimizeRoundTripVoyage(demoVoyage, mvCoastalExpress, competing, [mangaluruPort, cochinPort], []);
  // 150 + 140 = 290t beats 190t alone!
  assert.equal(result.outbound.totalAllocatedTonnes, 290);
  assert.deepEqual(
    result.outbound.recommendedCargo.map((c) => c.id).sort(),
    ['k2', 'k3']
  );
  assert.equal(result.outbound.rejectedCargo.length, 1);
  assert.match(result.outbound.rejectedCargo[0].reasons[0], /capacity/i);
});

test('Closed destination port blocks all allocations with clear explanation', () => {
  const closedCochin: Port = { ...cochinPort, operationalStatus: 'Closed', loadingReadiness: 'Halted' };
  const cargo = [makeCargo({ id: 'c1', cargoName: 'Rice', weightTonnes: 120, volumeM3: 240 })];
  const result = optimizeRoundTripVoyage(demoVoyage, mvCoastalExpress, cargo, [mangaluruPort, closedCochin], []);
  assert.equal(result.outbound.totalAllocatedTonnes, 0);
  assert.equal(result.outbound.utilizationPct, 0);
  assert.match(result.outbound.rejectedCargo[0].reasons.join(' '), /closed/i);
});

test('Voyage schedule validation prevents overlapping voyages and invalid return dates', () => {
  const badReturn = validateVoyageSchedule(
    {
      vesselId: mvCoastalExpress.id,
      originPort: 'New Mangalore Port',
      destinationPort: 'Cochin Port',
      departureDate: '2026-12-10',
      arrivalDate: '2026-12-12',
      returnDepartureDate: '2026-12-11',
      returnArrivalDate: '2026-12-14',
      availableCapacityTonnes: 300,
      availableVolumeM3: 900,
    },
    mvCoastalExpress,
    [demoVoyage]
  );
  assert.equal(badReturn.valid, false);
  assert.match(badReturn.error ?? '', /return departure/i);

  const overlapping = validateVoyageSchedule(
    {
      vesselId: mvCoastalExpress.id,
      originPort: 'New Mangalore Port',
      destinationPort: 'Cochin Port',
      departureDate: '2026-12-05',
      arrivalDate: '2026-12-07',
      returnDepartureDate: '2026-12-08',
      returnArrivalDate: '2026-12-10',
      availableCapacityTonnes: 300,
      availableVolumeM3: 900,
    },
    mvCoastalExpress,
    [demoVoyage]
  );
  assert.equal(overlapping.valid, false);
  assert.match(overlapping.error ?? '', /conflicts/i);
});
