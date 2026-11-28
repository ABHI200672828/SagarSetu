import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  AuditLog,
  Booking,
  Cargo,
  NotificationItem,
  OperatorPaymentProfile,
  Port,
  UserProfile,
  UserRole,
  Vessel,
  Voyage,
} from '../src/shared/types';
import { calculateFreightAmountInr, DEMO_UPI_ID } from '../src/shared/payments';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, originalHash] = stored.split(':');
  if (!salt || !originalHash) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const originalBuf = Buffer.from(originalHash, 'hex');
  if (derived.length !== originalBuf.length) return false;
  return crypto.timingSafeEqual(derived, originalBuf);
}

const dataDir = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

export const db = new DatabaseSync(path.join(dataDir, 'sagar_setu.db'));
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    organization TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('cargo_owner', 'vessel_operator', 'port_operator', 'admin')),
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ports (
    id TEXT PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    code TEXT NOT NULL,
    state TEXT NOT NULL,
    operational_status TEXT NOT NULL CHECK(operational_status IN ('Open', 'Restricted', 'Closed')),
    supported_categories TEXT NOT NULL,
    handling_equipment TEXT NOT NULL,
    berths_available INTEGER NOT NULL,
    total_berths INTEGER NOT NULL,
    loading_readiness TEXT NOT NULL CHECK(loading_readiness IN ('Ready', 'Limited', 'Halted')),
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS cargo (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users(id),
    owner_name TEXT NOT NULL,
    cargo_name TEXT NOT NULL,
    commodity_type TEXT NOT NULL,
    weight_tonnes REAL NOT NULL,
    volume_m3 REAL NOT NULL,
    origin_port TEXT NOT NULL,
    destination_port TEXT NOT NULL,
    ready_date TEXT NOT NULL,
    delivery_deadline TEXT NOT NULL,
    temperature_req TEXT NOT NULL,
    is_hazardous INTEGER NOT NULL DEFAULT 0,
    special_handling TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS vessels (
    id TEXT PRIMARY KEY,
    operator_id TEXT NOT NULL REFERENCES users(id),
    operator_name TEXT NOT NULL,
    vessel_name TEXT NOT NULL,
    vessel_type TEXT NOT NULL,
    capacity_tonnes REAL NOT NULL,
    capacity_volume_m3 REAL NOT NULL,
    supported_cargo_types TEXT NOT NULL,
    refrigerated INTEGER NOT NULL DEFAULT 0,
    handling_capabilities TEXT NOT NULL,
    home_port TEXT NOT NULL,
    availability_status TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS voyages (
    id TEXT PRIMARY KEY,
    vessel_id TEXT NOT NULL REFERENCES vessels(id),
    vessel_name TEXT NOT NULL,
    operator_id TEXT NOT NULL REFERENCES users(id),
    origin_port TEXT NOT NULL,
    destination_port TEXT NOT NULL,
    departure_date TEXT NOT NULL,
    arrival_date TEXT NOT NULL,
    return_departure_date TEXT NOT NULL,
    return_arrival_date TEXT NOT NULL,
    available_capacity_tonnes REAL NOT NULL,
    available_volume_m3 REAL NOT NULL,
    allocated_tonnes REAL NOT NULL DEFAULT 0,
    allocated_volume_m3 REAL NOT NULL DEFAULT 0,
    return_allocated_tonnes REAL NOT NULL DEFAULT 0,
    return_allocated_volume_m3 REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS vessel_location_reports (
    voyage_id TEXT NOT NULL REFERENCES voyages(id) ON DELETE CASCADE,
    leg TEXT NOT NULL CHECK(leg IN ('outbound', 'return')),
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    accuracy REAL NOT NULL,
    captured_at INTEGER NOT NULL,
    received_at INTEGER NOT NULL,
    PRIMARY KEY (voyage_id, leg, captured_at)
  );

  CREATE TABLE IF NOT EXISTS bookings (
    id TEXT PRIMARY KEY,
    voyage_id TEXT NOT NULL REFERENCES voyages(id),
    cargo_id TEXT NOT NULL REFERENCES cargo(id),
    owner_id TEXT NOT NULL REFERENCES users(id),
    operator_id TEXT NOT NULL REFERENCES users(id),
    leg TEXT NOT NULL CHECK(leg IN ('outbound', 'return')),
    weight_tonnes REAL NOT NULL,
    volume_m3 REAL NOT NULL,
    status TEXT NOT NULL,
    freight_amount_inr REAL NOT NULL DEFAULT 0,
    payment_status TEXT NOT NULL DEFAULT 'Unpaid',
    payment_method TEXT,
    payment_reference TEXT,
    paid_at TEXT,
    created_at TEXT NOT NULL,
    UNIQUE(voyage_id, cargo_id)
  );

  CREATE TABLE IF NOT EXISTS operator_payment_profiles (
    operator_id TEXT PRIMARY KEY REFERENCES users(id),
    payee_name TEXT NOT NULL,
    upi_id TEXT NOT NULL,
    bank_name TEXT NOT NULL,
    account_number_masked TEXT NOT NULL,
    ifsc_code TEXT NOT NULL,
    preferred_method TEXT NOT NULL DEFAULT 'UPI_QR',
    custom_qr_data_url TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS coastal_port_assignments (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    port_id TEXT NOT NULL REFERENCES ports(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, port_id)
  );

  CREATE TABLE IF NOT EXISTS coastal_consignments (
    booking_id TEXT PRIMARY KEY REFERENCES bookings(id) ON DELETE CASCADE,
    details_json TEXT NOT NULL,
    consignee_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    claim_hash TEXT,
    claim_expires_at INTEGER,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS coastal_pickup_authorisations (
    booking_id TEXT PRIMARY KEY REFERENCES coastal_consignments(booking_id) ON DELETE CASCADE,
    consignee_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    collector TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS coastal_handoffs (
    booking_id TEXT NOT NULL REFERENCES coastal_consignments(booking_id) ON DELETE CASCADE,
    step TEXT NOT NULL,
    actor_id TEXT NOT NULL REFERENCES users(id),
    actor_name TEXT NOT NULL,
    references_json TEXT NOT NULL,
    recorded_at TEXT NOT NULL,
    PRIMARY KEY (booking_id, step)
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    actor_id TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    actor_role TEXT NOT NULL,
    action TEXT NOT NULL,
    details TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
`);

function ensurePaymentSchemaMigrations(): void {
  const columns = db.prepare('PRAGMA table_info(bookings)').all() as Array<{ name: string }>;
  const colNames = new Set(columns.map((c) => c.name));
  if (!colNames.has('freight_amount_inr')) {
    db.exec('ALTER TABLE bookings ADD COLUMN freight_amount_inr REAL NOT NULL DEFAULT 0;');
  }
  if (!colNames.has('payment_status')) {
    db.exec("ALTER TABLE bookings ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'Unpaid';");
  }
  if (!colNames.has('payment_method')) {
    db.exec('ALTER TABLE bookings ADD COLUMN payment_method TEXT;');
  }
  if (!colNames.has('payment_reference')) {
    db.exec('ALTER TABLE bookings ADD COLUMN payment_reference TEXT;');
  }
  if (!colNames.has('paid_at')) {
    db.exec('ALTER TABLE bookings ADD COLUMN paid_at TEXT;');
  }

  const profileColumns = db
    .prepare('PRAGMA table_info(operator_payment_profiles)')
    .all() as Array<{ name: string }>;
  const profileColNames = new Set(profileColumns.map((c) => c.name));
  if (!profileColNames.has('custom_qr_data_url')) {
    db.exec('ALTER TABLE operator_payment_profiles ADD COLUMN custom_qr_data_url TEXT;');
  }

  // Backfill any existing bookings with calculated freight total (weight + volume)
  const zeroFreightRows = db
    .prepare(
      `SELECT b.id, b.weight_tonnes, b.volume_m3, c.commodity_type, c.temperature_req
       FROM bookings b
       JOIN cargo c ON b.cargo_id = c.id
       WHERE COALESCE(b.freight_amount_inr, 0) <= 0`
    )
    .all() as Array<{
    id: string;
    weight_tonnes: number;
    volume_m3: number;
    commodity_type: string;
    temperature_req: string;
  }>;
  for (const row of zeroFreightRows) {
    const quote = calculateFreightAmountInr({
      weightTonnes: Number(row.weight_tonnes),
      volumeM3: Number(row.volume_m3),
      commodityType: row.commodity_type,
      temperatureReq: row.temperature_req as Cargo['temperatureReq'],
    });
    db.prepare('UPDATE bookings SET freight_amount_inr = ? WHERE id = ?').run(quote.totalInr, row.id);
  }
}

ensurePaymentSchemaMigrations();
if (!(db.prepare('PRAGMA table_info(bookings)').all() as Array<{ name: string }>).some(({ name }) => name === 'coastal_required')) {
  db.exec('ALTER TABLE bookings ADD COLUMN coastal_required INTEGER NOT NULL DEFAULT 0');
}

export const DEMO_PASSWORD = process.env.DEMO_ACCOUNT_PASSWORD || 'SagarSetu@2026';

export function seedDemoData(forceReset = false): void {
  const existingUsers = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
  if (!forceReset && existingUsers.cnt > 0) {
    return;
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    if (forceReset) {
      db.exec(`
        DELETE FROM notifications;
        DELETE FROM audit_logs;
        DELETE FROM bookings;
        DELETE FROM voyages;
        DELETE FROM vessels;
        DELETE FROM cargo;
        DELETE FROM ports;
        DELETE FROM operator_payment_profiles;
        DELETE FROM users;
      `);
    }

    const now = '2026-11-26T09:00:00.000Z';
    const demoHash = hashPassword(DEMO_PASSWORD);

    const insertUser = db.prepare(`
      INSERT INTO users (id, name, email, password_hash, organization, role, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    insertUser.run('user-owner-a', 'Ananya Rao', 'owner@malabartraders.in', demoHash, 'Business A — Malabar Traders', 'cargo_owner', now);
    insertUser.run('user-operator-1', 'Capt. Rohan Deshmukh', 'operator@coastalexpress.in', demoHash, 'Coastal Express Shipping', 'vessel_operator', now);
    insertUser.run('user-port-1', 'Meera Menon', 'port@newmangalore.in', demoHash, 'Coastal Port Operations Desk', 'port_operator', now);
    insertUser.run('user-admin-1', 'Arjun Verma', 'admin@sagarsetu.in', demoHash, 'Sagar Setu Network Admin', 'admin', now);

    const insertPort = db.prepare(`
      INSERT INTO ports (id, name, code, state, operational_status, supported_categories, handling_equipment, berths_available, total_berths, loading_readiness, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const allSupportedCategories = JSON.stringify([
      'Rice & Grains',
      'Textiles',
      'Machinery',
      'Spices',
      'Coir & Rubber',
      'Frozen Seafood',
      'Construction Materials',
      'General Cargo',
    ]);

    const allHandlingEquipment = JSON.stringify([
      'Container Gantry',
      'Palletized Forklift',
      'Heavy Lift Crane',
      'Bulk Bag Conveyor',
      'Reefer Plug-In',
    ]);

    insertPort.run(
      'port-nmpt',
      'New Mangalore Port',
      'INIXE',
      'Karnataka',
      'Open',
      allSupportedCategories,
      allHandlingEquipment,
      4,
      6,
      'Ready',
      now
    );

    insertPort.run(
      'port-cochin',
      'Cochin Port',
      'INCOK',
      'Kerala',
      'Open',
      allSupportedCategories,
      allHandlingEquipment,
      5,
      8,
      'Ready',
      now
    );

    insertPort.run(
      'port-mumbai',
      'Mumbai Port (MbPA)',
      'INBOM',
      'Maharashtra',
      'Open',
      allSupportedCategories,
      allHandlingEquipment,
      6,
      10,
      'Ready',
      now
    );

    insertPort.run(
      'port-mormugao',
      'Mormugao Port',
      'INMRM',
      'Goa',
      'Open',
      allSupportedCategories,
      allHandlingEquipment,
      4,
      6,
      'Ready',
      now
    );

    const insertVessel = db.prepare(`
      INSERT INTO vessels (id, operator_id, operator_name, vessel_name, vessel_type, capacity_tonnes, capacity_volume_m3, supported_cargo_types, refrigerated, handling_capabilities, home_port, availability_status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertVessel.run(
      'vessel-coastal-express',
      'user-operator-1',
      'Coastal Express Shipping',
      'MV Coastal Express',
      'Coastal Feeder Vessel',
      300,
      900,
      JSON.stringify([
        'Rice & Grains',
        'Textiles',
        'Machinery',
        'Spices',
        'Coir & Rubber',
        'Construction Materials',
        'General Cargo',
      ]),
      0,
      JSON.stringify(['Container Gantry', 'Palletized Forklift', 'Heavy Lift Crane', 'Bulk Bag Conveyor']),
      'New Mangalore Port',
      'Available',
      now
    );

    insertVessel.run(
      'vessel-sahyadri-reefer',
      'user-operator-1',
      'Coastal Express Shipping',
      'MV Sahyadri Reefer',
      'Refrigerated Coastal Carrier',
      240,
      720,
      JSON.stringify(['Frozen Seafood', 'Spices', 'Rice & Grains', 'Textiles', 'General Cargo']),
      1,
      JSON.stringify(['Container Gantry', 'Palletized Forklift', 'Reefer Plug-In']),
      'Cochin Port',
      'Available',
      now
    );

    insertVessel.run(
      'vessel-konkan-star',
      'user-operator-1',
      'Coastal Express Shipping',
      'MV Konkan Star',
      'Multi-Purpose Coastal Vessel',
      350,
      1050,
      JSON.stringify([
        'Rice & Grains',
        'Textiles',
        'Machinery',
        'Spices',
        'Coir & Rubber',
        'Construction Materials',
        'General Cargo',
      ]),
      0,
      JSON.stringify(['Container Gantry', 'Palletized Forklift', 'Heavy Lift Crane', 'Bulk Bag Conveyor']),
      'Mumbai Port (MbPA)',
      'Available',
      now
    );

    const insertVoyage = db.prepare(`
      INSERT INTO voyages (id, vessel_id, vessel_name, operator_id, origin_port, destination_port, departure_date, arrival_date, return_departure_date, return_arrival_date, available_capacity_tonnes, available_volume_m3, allocated_tonnes, allocated_volume_m3, return_allocated_tonnes, return_allocated_volume_m3, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?, ?)
    `);

    insertVoyage.run(
      'voyage-01',
      'vessel-coastal-express',
      'MV Coastal Express',
      'user-operator-1',
      'New Mangalore Port',
      'Cochin Port',
      '2026-12-01T08:30',
      '2026-12-03T14:15',
      '2026-12-04T09:00',
      '2026-12-06T15:30',
      300,
      900,
      'Planned',
      now
    );

    insertVoyage.run(
      'voyage-02',
      'vessel-sahyadri-reefer',
      'MV Sahyadri Reefer',
      'user-operator-1',
      'Cochin Port',
      'Mumbai Port (MbPA)',
      '2026-12-02T10:00',
      '2026-12-05T16:30',
      '2026-12-06T08:15',
      '2026-12-09T17:00',
      240,
      720,
      'Planned',
      now
    );

    insertVoyage.run(
      'voyage-03',
      'vessel-konkan-star',
      'MV Konkan Star',
      'user-operator-1',
      'Mumbai Port (MbPA)',
      'New Mangalore Port',
      '2026-12-02T07:45',
      '2026-12-04T13:00',
      '2026-12-05T10:30',
      '2026-12-07T18:15',
      350,
      1050,
      'Planned',
      now
    );

    insertVoyage.run(
      'voyage-04',
      'vessel-konkan-star',
      'MV Konkan Star',
      'user-operator-1',
      'New Mangalore Port',
      'Cochin Port',
      '2026-12-08T08:00',
      '2026-12-10T12:30',
      '2026-12-11T09:15',
      '2026-12-13T14:00',
      350,
      1050,
      'Planned',
      now
    );

    insertVoyage.run(
      'voyage-05',
      'vessel-coastal-express',
      'MV Coastal Express',
      'user-operator-1',
      'New Mangalore Port',
      'Mormugao Port',
      '2026-12-08T07:30',
      '2026-12-09T16:00',
      '2026-12-10T08:45',
      '2026-12-11T17:30',
      300,
      900,
      'Planned',
      now
    );

    const insertCargo = db.prepare(`
      INSERT INTO cargo (id, owner_id, owner_name, cargo_name, commodity_type, weight_tonnes, volume_m3, origin_port, destination_port, ready_date, delivery_deadline, temperature_req, is_hazardous, special_handling, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertCargo.run(
      'cargo-01',
      'user-owner-a',
      'Business A — Malabar Traders',
      'Basmati & Sona Masoori Rice',
      'Rice & Grains',
      120,
      240,
      'New Mangalore Port',
      'Cochin Port',
      '2026-11-28T08:00',
      '2026-12-12T18:00',
      'Ambient',
      0,
      'Dry moisture-sealed jumbo sacks on pallets',
      'Registered',
      now
    );

    insertCargo.run(
      'cargo-02',
      'user-owner-a',
      'Business A — Malabar Traders',
      'Malabar Black Pepper & Cardamom',
      'Spices',
      100,
      220,
      'Cochin Port',
      'New Mangalore Port',
      '2026-12-02T10:30',
      '2026-12-15T17:00',
      'Ambient',
      0,
      'Ventilated spice sacks on euro-pallets',
      'Registered',
      now
    );

    insertCargo.run(
      'cargo-03',
      'user-owner-a',
      'Business A — Malabar Traders',
      'Frozen Malabar Prawns',
      'Frozen Seafood',
      85,
      180,
      'Cochin Port',
      'Mumbai Port (MbPA)',
      '2026-11-30T07:15',
      '2026-12-09T16:00',
      'Frozen (-18C)',
      0,
      'Continuous -18C reefer plug-in required',
      'Registered',
      now
    );

    insertCargo.run(
      'cargo-04',
      'user-owner-a',
      'Business A — Malabar Traders',
      'Precision Industrial Machinery',
      'Machinery',
      140,
      310,
      'Mumbai Port (MbPA)',
      'New Mangalore Port',
      '2026-11-29T11:00',
      '2026-12-08T18:30',
      'Ambient',
      0,
      'Heavy-lift wooden crates with crane sling points marked',
      'Registered',
      now
    );

    insertCargo.run(
      'cargo-05',
      'user-owner-a',
      'Business A — Malabar Traders',
      'Granite Slabs & Coastal Tiles',
      'Construction Materials',
      110,
      200,
      'New Mangalore Port',
      'Mormugao Port',
      '2026-12-05T09:00',
      '2026-12-12T17:30',
      'Ambient',
      0,
      'Strapped A-frame stone racks for gantry lift',
      'Registered',
      now
    );

    db.prepare(`
      INSERT INTO operator_payment_profiles (operator_id, payee_name, upi_id, bank_name, account_number_masked, ifsc_code, preferred_method, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'user-operator-1',
      'Coastal Express Shipping',
      DEMO_UPI_ID,
      'State Bank of India (Coastal Corporate)',
      'XXXX-XXXX-4821',
      'SBIN0004821',
      'UPI_QR',
      now
    );

    db.prepare(`
      INSERT INTO audit_logs (id, actor_id, actor_name, actor_role, action, details, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      'log-seed-init',
      'user-admin-1',
      'Arjun Verma',
      'admin',
      'DEMO_DATA_INITIALIZED',
      'Seeded 5 best-matching coastal cargo examples, 3 vessels, 5 scheduled voyages, and 4 open ports.',
      now
    );

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

seedDemoData(false);

// Ensure existing seeded operator also has a default payment profile
db.prepare(`
  INSERT OR IGNORE INTO operator_payment_profiles (operator_id, payee_name, upi_id, bank_name, account_number_masked, ifsc_code, preferred_method, updated_at)
  SELECT id, organization, ?, 'State Bank of India (Coastal Corporate)', 'XXXX-XXXX-4821', 'SBIN0004821', 'UPI_QR', created_at
  FROM users WHERE id = 'user-operator-1'
`).run(DEMO_UPI_ID);

export function mapUser(row: Record<string, unknown>): UserProfile {
  return {
    id: String(row.id),
    name: String(row.name),
    email: String(row.email),
    organization: String(row.organization),
    role: row.role as UserRole,
    createdAt: String(row.created_at),
  };
}

export function mapPort(row: Record<string, unknown>): Port {
  return {
    id: String(row.id),
    name: String(row.name),
    code: String(row.code),
    state: String(row.state),
    operationalStatus: row.operational_status as Port['operationalStatus'],
    supportedCategories: JSON.parse(String(row.supported_categories)) as string[],
    handlingEquipment: JSON.parse(String(row.handling_equipment)) as string[],
    berthsAvailable: Number(row.berths_available),
    totalBerths: Number(row.total_berths),
    loadingReadiness: row.loading_readiness as Port['loadingReadiness'],
    updatedAt: String(row.updated_at),
  };
}

export function mapCargo(row: Record<string, unknown>): Cargo {
  return {
    id: String(row.id),
    ownerId: String(row.owner_id),
    ownerName: String(row.owner_name),
    cargoName: String(row.cargo_name),
    commodityType: String(row.commodity_type),
    weightTonnes: Number(row.weight_tonnes),
    volumeM3: Number(row.volume_m3),
    originPort: String(row.origin_port),
    destinationPort: String(row.destination_port),
    readyDate: String(row.ready_date),
    deliveryDeadline: String(row.delivery_deadline),
    temperatureReq: row.temperature_req as Cargo['temperatureReq'],
    isHazardous: Boolean(row.is_hazardous),
    specialHandling: String(row.special_handling ?? ''),
    status: row.status as Cargo['status'],
    createdAt: String(row.created_at),
  };
}

export function mapVessel(row: Record<string, unknown>): Vessel {
  return {
    id: String(row.id),
    operatorId: String(row.operator_id),
    operatorName: String(row.operator_name),
    vesselName: String(row.vessel_name),
    vesselType: String(row.vessel_type),
    capacityTonnes: Number(row.capacity_tonnes),
    capacityVolumeM3: Number(row.capacity_volume_m3),
    supportedCargoTypes: JSON.parse(String(row.supported_cargo_types)) as string[],
    refrigerated: Boolean(row.refrigerated),
    handlingCapabilities: JSON.parse(String(row.handling_capabilities)) as string[],
    homePort: String(row.home_port),
    availabilityStatus: row.availability_status as Vessel['availabilityStatus'],
    createdAt: String(row.created_at),
  };
}

export function mapVoyage(row: Record<string, unknown>): Voyage {
  return {
    id: String(row.id),
    vesselId: String(row.vessel_id),
    vesselName: String(row.vessel_name),
    operatorId: String(row.operator_id),
    originPort: String(row.origin_port),
    destinationPort: String(row.destination_port),
    departureDate: String(row.departure_date),
    arrivalDate: String(row.arrival_date),
    returnDepartureDate: String(row.return_departure_date),
    returnArrivalDate: String(row.return_arrival_date),
    availableCapacityTonnes: Number(row.available_capacity_tonnes),
    availableVolumeM3: Number(row.available_volume_m3),
    allocatedTonnes: Number(row.allocated_tonnes),
    allocatedVolumeM3: Number(row.allocated_volume_m3),
    returnAllocatedTonnes: Number(row.return_allocated_tonnes),
    returnAllocatedVolumeM3: Number(row.return_allocated_volume_m3),
    status: row.status as Voyage['status'],
    createdAt: String(row.created_at),
  };
}

export function mapPaymentProfile(row: Record<string, unknown>): OperatorPaymentProfile {
  return {
    operatorId: String(row.operator_id),
    payeeName: String(row.payee_name),
    upiId: String(row.upi_id),
    bankName: String(row.bank_name),
    accountNumberMasked: String(row.account_number_masked),
    ifscCode: String(row.ifsc_code),
    preferredMethod: (row.preferred_method === 'NEFT_RTGS' ? 'NEFT_RTGS' : 'UPI_QR'),
    customQrDataUrl: row.custom_qr_data_url ? String(row.custom_qr_data_url) : null,
    updatedAt: String(row.updated_at),
  };
}

export function mapBooking(row: Record<string, unknown>): Booking {
  return {
    id: String(row.id),
    voyageId: String(row.voyage_id),
    cargoId: String(row.cargo_id),
    ownerId: String(row.owner_id),
    operatorId: String(row.operator_id),
    leg: row.leg as Booking['leg'],
    weightTonnes: Number(row.weight_tonnes),
    volumeM3: Number(row.volume_m3),
    status: row.status as Booking['status'],
    coastalRequired: Boolean(row.coastal_required),
    hasShippingInstructions: Boolean(row.has_shipping_instructions),
    freightAmountInr: Number(row.freight_amount_inr ?? 0),
    paymentStatus: (row.payment_status as Booking['paymentStatus']) || 'Unpaid',
    paymentMethod: row.payment_method ? (row.payment_method as Booking['paymentMethod']) : null,
    paymentReference: row.payment_reference ? String(row.payment_reference) : null,
    paidAt: row.paid_at ? String(row.paid_at) : null,
    cargoName: row.cargo_name ? String(row.cargo_name) : undefined,
    commodityType: row.commodity_type ? String(row.commodity_type) : undefined,
    ownerName: row.owner_name ? String(row.owner_name) : undefined,
    originPort: row.origin_port ? String(row.origin_port) : undefined,
    destinationPort: row.destination_port ? String(row.destination_port) : undefined,
    deliveryDeadline: row.delivery_deadline ? String(row.delivery_deadline) : undefined,
    vesselName: row.vessel_name ? String(row.vessel_name) : undefined,
    createdAt: String(row.created_at),
  };
}

export function mapNotification(row: Record<string, unknown>): NotificationItem {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    title: String(row.title),
    message: String(row.message),
    read: Boolean(row.read),
    createdAt: String(row.created_at),
  };
}

export function mapAuditLog(row: Record<string, unknown>): AuditLog {
  return {
    id: String(row.id),
    actorId: String(row.actor_id),
    actorName: String(row.actor_name),
    actorRole: row.actor_role as UserRole,
    action: String(row.action),
    details: String(row.details),
    createdAt: String(row.created_at),
  };
}
