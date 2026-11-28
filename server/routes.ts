import crypto from 'node:crypto';
import express from 'express';
import type { Response } from 'express';
import { createCoastalRouter } from './coastal';
import { sendBookingReceipt } from './bookingReceipt';
import { adminEmail, canUseAccount, demoAccountIds, demoAccountsEnabled } from './config';
import { isCoastalPilotCargo } from '../src/shared/coastal';
import { isScheduleDateTime } from '../src/shared/voyageSchedule';
import { LOCATION_HISTORY_LIMIT, LOCATION_REPORT_INTERVAL_MS, parseLocationFix } from '../src/shared/vesselLocation';
import {
  db,
  hashPassword,
  mapAuditLog,
  mapBooking,
  mapCargo,
  mapNotification,
  mapPaymentProfile,
  mapPort,
  mapUser,
  mapVessel,
  mapVoyage,
  seedDemoData,
  verifyPassword,
} from './db';
import {
  clearSessionCookie,
  extractAuthenticatedUser,
  requireAuth,
  requireRole,
  setSessionCookie,
  signSessionToken,
  verifyFirebaseToken,
  type AuthenticatedRequest,
} from './auth';
import {
  evaluateCargoEligibility,
  optimizeRoundTripVoyage,
  validateVoyageSchedule,
} from '../src/shared/optimizer';
import {
  calculateFreightAmountInr,
  isSafeRasterQrDataUrl,
  isValidUtrReference,
  MAX_QR_IMAGE_BYTES,
} from '../src/shared/payments';
import type { Booking, BookingLeg, Cargo, UserProfile, UserRole, Voyage } from '../src/shared/types';

const sseClients = new Set<Response>();

function broadcastEvent(resource: string): void {
  const payload = `data: ${JSON.stringify({ type: 'sync', resource, timestamp: new Date().toISOString() })}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

function createNotification(userId: string, title: string, message: string): void {
  const id = `notif-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(
    'INSERT INTO notifications (id, user_id, title, message, read, created_at) VALUES (?, ?, ?, ?, 0, ?)'
  ).run(id, userId, title, message, new Date().toISOString());
}

function addAuditLog(actor: UserProfile, action: string, details: string): void {
  const id = `log-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(
    'INSERT INTO audit_logs (id, actor_id, actor_name, actor_role, action, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(id, actor.id, actor.name, actor.role, action, details, new Date().toISOString());
}

function getAllPorts() {
  return db.prepare('SELECT * FROM ports ORDER BY name ASC').all().map((r) => mapPort(r as Record<string, unknown>));
}

function getAllCargo() {
  return db.prepare('SELECT * FROM cargo ORDER BY created_at DESC').all().map((r) => mapCargo(r as Record<string, unknown>));
}

function getAllVessels() {
  return db.prepare('SELECT * FROM vessels ORDER BY vessel_name ASC').all().map((r) => mapVessel(r as Record<string, unknown>));
}

function getAllVoyages() {
  return db.prepare('SELECT * FROM voyages ORDER BY departure_date ASC').all().map((r) => mapVoyage(r as Record<string, unknown>));
}

function getAllBookings() {
  const rows = db
    .prepare(
      `SELECT b.*, c.cargo_name, c.commodity_type, c.owner_name, c.origin_port, c.destination_port, c.delivery_deadline, v.vessel_name,
              EXISTS (SELECT 1 FROM coastal_consignments d WHERE d.booking_id = b.id) AS has_shipping_instructions
       FROM bookings b
       JOIN cargo c ON b.cargo_id = c.id
       JOIN voyages v ON b.voyage_id = v.id
       ORDER BY b.created_at DESC`
    )
    .all();
  return rows.map((r) => mapBooking(r as Record<string, unknown>));
}

function getAllPaymentProfiles() {
  return db
    .prepare('SELECT * FROM operator_payment_profiles ORDER BY updated_at DESC')
    .all()
    .map((r) => mapPaymentProfile(r as Record<string, unknown>));
}

function getAssignedPortIds(userId: string): string[] {
  return (db.prepare('SELECT port_id FROM coastal_port_assignments WHERE user_id = ?').all(userId) as Array<{ port_id: string }>)
    .map((assignment) => assignment.port_id);
}

function canReadPayment(user: UserProfile, booking: Booking): boolean {
  return user.role === 'admin' || user.id === booking.ownerId || user.id === booking.operatorId;
}

function getBookingsForNetwork(user: UserProfile, bookings = getAllBookings()) {
  return bookings.map((booking) => {
    if (canReadPayment(user, booking)) return booking;
    const { freightAmountInr, paymentStatus, paymentMethod, paymentReference, paidAt, ...shared } = booking;
    return shared;
  });
}

function checkBookingEligibility(booking: Booking, cargo: Cargo, voyage: Voyage): string | undefined {
  const vesselRow = db.prepare('SELECT * FROM vessels WHERE id = ?').get(voyage.vesselId);
  if (!vesselRow) return 'The assigned vessel is unavailable.';
  const ports = new Map(getAllPorts().map((port) => [port.name, port]));
  return evaluateCargoEligibility(cargo, voyage, mapVessel(vesselRow), ports, booking.leg, 'confirmation').reasons[0];
}

export function createApiRouter(): express.Router {
  const router = express.Router();
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  router.use(createCoastalRouter(broadcastEvent));

  // Public overview metrics for Landing Page (no PII)
  router.get('/public/overview', (_req, res) => {
    const ports = getAllPorts();
    const voyages = getAllVoyages();
    const cargoCount = (db.prepare('SELECT COUNT(*) as cnt FROM cargo').get() as { cnt: number }).cnt;
    const vesselCount = (db.prepare('SELECT COUNT(*) as cnt FROM vessels').get() as { cnt: number }).cnt;
    res.json({
      ports: ports.map((p) => ({
        id: p.id,
        name: p.name,
        code: p.code,
        state: p.state,
        operationalStatus: p.operationalStatus,
        berthsAvailable: p.berthsAvailable,
        totalBerths: p.totalBerths,
        loadingReadiness: p.loadingReadiness,
      })),
      activeVoyages: voyages.length,
      registeredCargo: cargoCount,
      registeredVessels: vesselCount,
    });
  });

  // Real-time SSE stream
  router.get('/events', (req, res) => {
    const user = extractAuthenticatedUser(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(`data: ${JSON.stringify({ type: 'connected', timestamp: new Date().toISOString() })}\n\n`);
    sseClients.add(res);

    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepAlive);
        sseClients.delete(res);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
  });

  // Auth routes
  router.get('/auth/me', (req, res) => {
    const user = extractAuthenticatedUser(req);
    if (!user) {
      res.json({ user: null, token: null, demoAccountsEnabled });
      return;
    }
    const token = signSessionToken(user);
    res.json({ user, token, demoAccountsEnabled });
  });

  router.post('/auth/login', (req, res) => {
    const { email, password } = req.body ?? {};
    if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }
    const row = db
      .prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)')
      .get(email.trim()) as Record<string, unknown> | undefined;
    if (!row || !canUseAccount(String(row.id)) || !verifyPassword(password, String(row.password_hash))) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    const user = mapUser(row);
    const token = signSessionToken(user);
    setSessionCookie(req, res, token);
    res.json({ user, token });
  });

  router.post('/auth/register', (req, res) => {
    const { name, email, password, organization, role } = req.body ?? {};
    if (
      typeof name !== 'string' ||
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      typeof organization !== 'string'
    ) {
      res.status(400).json({ error: 'All registration fields are required.' });
      return;
    }
    if (name.trim().length < 2 || organization.trim().length < 2) {
      res.status(400).json({ error: 'Name and organization must be at least 2 characters.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (email.trim().toLowerCase() === adminEmail) {
      res.status(400).json({ error: 'Use Google sign-in for the configured administrator account.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }
    const allowedRoles: UserRole[] = ['cargo_owner', 'vessel_operator', 'port_operator'];
    if (!allowedRoles.includes(role as UserRole)) {
      res.status(400).json({
        error: 'Please select Cargo Owner, Vessel Operator, or Port Operator.',
      });
      return;
    }
    const existing = db
      .prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)')
      .get(email.trim());
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const id = `user-${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    const passwordHash = hashPassword(password);
    db.prepare(
      'INSERT INTO users (id, name, email, password_hash, organization, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(id, name.trim(), email.trim().toLowerCase(), passwordHash, organization.trim(), role, now);

    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Record<string, unknown>;
    const user = mapUser(row);
    addAuditLog(user, 'USER_REGISTERED', `${user.organization} (${user.role}) registered.`);
    const token = signSessionToken(user);
    setSessionCookie(req, res, token);
    broadcastEvent('users');
    res.status(201).json({ user, token });
  });

  router.post('/auth/demo-login', (req, res) => {
    if (!demoAccountsEnabled) {
      res.status(404).json({ error: 'Demo accounts are disabled.' });
      return;
    }
    const { role } = req.body ?? {};
    if (typeof role !== 'string' || !Object.hasOwn(demoAccountIds, role)) {
      res.status(400).json({ error: 'Invalid demo role requested.' });
      return;
    }
    const id = demoAccountIds[role as UserRole];
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      seedDemoData(false);
    }
    const finalRow = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!finalRow) {
      res.status(500).json({ error: 'Demo account unavailable.' });
      return;
    }
    const user = mapUser(finalRow);
    const token = signSessionToken(user);
    setSessionCookie(req, res, token);
    res.json({ user, token });
  });

  router.post('/auth/firebase', async (req, res) => {
    const { idToken, role, organization } = req.body ?? {};
    if (typeof idToken !== 'string' || !idToken) {
      res.status(400).json({ error: 'Firebase ID token is required.' });
      return;
    }
    const verified = await verifyFirebaseToken(idToken);
    if (!verified) {
      res.status(401).json({ error: 'Invalid or expired Firebase Google sign-in token.' });
      return;
    }

    let row = db
      .prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)')
      .get(verified.email) as Record<string, unknown> | undefined;
    const firebaseAccountId = `fb-${verified.uid.slice(0, 16)}`;
    if (row && row.id !== firebaseAccountId) {
      res.status(409).json({ error: 'This email is already registered with another sign-in method. Use the original method to sign in.' });
      return;
    }

    if (!row) {
      const assignedRole: UserRole =
        verified.email.toLowerCase() === adminEmail
          ? 'admin'
          : ['cargo_owner', 'vessel_operator', 'port_operator'].includes(String(role))
            ? (role as UserRole)
            : 'cargo_owner';
      const id = firebaseAccountId;
      const now = new Date().toISOString();
      const randomPass = hashPassword(crypto.randomBytes(24).toString('hex'));
      db.prepare(
        'INSERT INTO users (id, name, email, password_hash, organization, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(
        id,
        verified.name,
        verified.email.toLowerCase(),
        randomPass,
        typeof organization === 'string' && organization.trim() ? organization.trim() : `${verified.name} Maritime`,
        assignedRole,
        now
      );
      row = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Record<string, unknown>;
    }

    if (!canUseAccount(String(row.id))) {
      res.status(403).json({ error: 'Demo accounts are disabled.' });
      return;
    }
    const user = mapUser(row);
    const token = signSessionToken(user);
    setSessionCookie(req, res, token);
    res.json({ user, token });
  });

  router.post('/auth/logout', (req, res) => {
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  // Shared network snapshot for authenticated dashboards
  router.get('/network-state', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const ports = getAllPorts();
    const cargo = getAllCargo();
    const vessels = getAllVessels();
    const voyages = getAllVoyages();
    const bookings = getAllBookings();
    const payableOperators = new Set(bookings
      .filter((booking) => booking.ownerId === user.id && !['Requested', 'Proposed', 'Rejected'].includes(booking.status))
      .map((booking) => booking.operatorId));
    const paymentProfiles = getAllPaymentProfiles().filter((profile) =>
      user.role === 'admin' || profile.operatorId === user.id || payableOperators.has(profile.operatorId));
    const notifications = db
      .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 30')
      .all(user.id)
      .map((r) => mapNotification(r as Record<string, unknown>));

    res.json({
      ports,
      cargo,
      vessels,
      voyages,
      bookings: getBookingsForNetwork(user, bookings),
      paymentProfiles,
      assignedPortIds: user.role === 'port_operator' ? getAssignedPortIds(user.id) : [],
      notifications,
    });
  });

  // Ports endpoints
  router.get('/ports', requireAuth, (_req, res) => {
    res.json({ ports: getAllPorts() });
  });

  router.patch('/ports/:id', requireAuth, requireRole('port_operator', 'admin'), (req: AuthenticatedRequest, res) => {
    const { id } = req.params;
    if (req.user!.role === 'port_operator' && !getAssignedPortIds(req.user!.id).includes(id)) {
      res.status(403).json({ error: 'Only staff assigned to this port may update its readiness.' });
      return;
    }
    const existing = db.prepare('SELECT * FROM ports WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Port not found.' });
      return;
    }

    const port = mapPort(existing);
    const {
      operationalStatus = port.operationalStatus,
      supportedCategories = port.supportedCategories,
      handlingEquipment = port.handlingEquipment,
      berthsAvailable = port.berthsAvailable,
      loadingReadiness = port.loadingReadiness,
    } = req.body ?? {};

    if (!['Open', 'Restricted', 'Closed'].includes(operationalStatus)) {
      res.status(400).json({ error: 'Invalid operational status.' });
      return;
    }
    if (!['Ready', 'Limited', 'Halted'].includes(loadingReadiness)) {
      res.status(400).json({ error: 'Invalid loading readiness.' });
      return;
    }
    const berthsNum = Number(berthsAvailable);
    if (!Number.isInteger(berthsNum) || berthsNum < 0 || berthsNum > port.totalBerths) {
      res.status(400).json({ error: `Berths available must be between 0 and ${port.totalBerths}.` });
      return;
    }
    if (!Array.isArray(supportedCategories) || supportedCategories.length === 0) {
      res.status(400).json({ error: 'Select at least one supported cargo category.' });
      return;
    }
    if (!Array.isArray(handlingEquipment) || handlingEquipment.length === 0) {
      res.status(400).json({ error: 'Select at least one handling facility.' });
      return;
    }

    const updatedAt = new Date().toISOString();
    db.prepare(
      `UPDATE ports
       SET operational_status = ?, supported_categories = ?, handling_equipment = ?, berths_available = ?, loading_readiness = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      operationalStatus,
      JSON.stringify(supportedCategories),
      JSON.stringify(handlingEquipment),
      berthsNum,
      loadingReadiness,
      updatedAt,
      id
    );

    addAuditLog(
      req.user!,
      'PORT_UPDATED',
      `${port.name}: Status ${operationalStatus}, Berths ${berthsNum}/${port.totalBerths}, Loading ${loadingReadiness}.`
    );
    broadcastEvent('ports');
    const updated = mapPort(db.prepare('SELECT * FROM ports WHERE id = ?').get(id) as Record<string, unknown>);
    res.json({ port: updated });
  });

  // Cargo endpoints
  router.get('/cargo', requireAuth, (_req, res) => {
    res.json({ cargo: getAllCargo() });
  });

  router.post('/cargo', requireAuth, requireRole('cargo_owner', 'admin'), (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const {
      cargoName,
      commodityType,
      weightTonnes,
      volumeM3,
      originPort,
      destinationPort,
      readyDate,
      deliveryDeadline,
      temperatureReq = 'Ambient',
      isHazardous = false,
      specialHandling = '',
    } = req.body ?? {};

    if (typeof cargoName !== 'string' || cargoName.trim().length < 2) {
      res.status(400).json({ error: 'Cargo name is required (min 2 characters).' });
      return;
    }
    if (typeof commodityType !== 'string' || !commodityType.trim()) {
      res.status(400).json({ error: 'Commodity type is required.' });
      return;
    }
    const weight = Number(weightTonnes);
    const volume = Number(volumeM3);
    if (!Number.isFinite(weight) || weight <= 0 || weight > 50000) {
      res.status(400).json({ error: 'Weight must be between 0.1 and 50,000 tonnes.' });
      return;
    }
    if (!Number.isFinite(volume) || volume <= 0 || volume > 100000) {
      res.status(400).json({ error: 'Volume must be between 0.1 and 100,000 m³.' });
      return;
    }
    if (typeof originPort !== 'string' || typeof destinationPort !== 'string' || originPort === destinationPort) {
      res.status(400).json({ error: 'Origin and destination ports must be different.' });
      return;
    }
    if (!isScheduleDateTime(readyDate) || !isScheduleDateTime(deliveryDeadline)) {
      res.status(400).json({ error: 'Enter a valid date and time (IST) for cargo readiness and the delivery deadline.' });
      return;
    }
    if (readyDate > deliveryDeadline) {
      res.status(400).json({ error: 'Delivery deadline cannot be earlier than ready date.' });
      return;
    }
    if (!['Ambient', 'Chilled (2-8C)', 'Frozen (-18C)'].includes(temperatureReq)) {
      res.status(400).json({ error: 'Invalid temperature requirement.' });
      return;
    }

    const hazardousBool = Boolean(isHazardous);
    const status = hazardousBool ? 'Specialist Review' : 'Registered';
    const id = `cargo-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO cargo (id, owner_id, owner_name, cargo_name, commodity_type, weight_tonnes, volume_m3, origin_port, destination_port, ready_date, delivery_deadline, temperature_req, is_hazardous, special_handling, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      user.id,
      user.organization,
      cargoName.trim(),
      commodityType.trim(),
      weight,
      volume,
      originPort,
      destinationPort,
      readyDate,
      deliveryDeadline,
      temperatureReq,
      hazardousBool ? 1 : 0,
      String(specialHandling || '').slice(0, 240),
      status,
      now
    );

    addAuditLog(
      user,
      'CARGO_REGISTERED',
      `${cargoName.trim()} (${weight} t, ${originPort} → ${destinationPort}) registered as ${status}.`
    );
    broadcastEvent('cargo');
    const created = mapCargo(db.prepare('SELECT * FROM cargo WHERE id = ?').get(id) as Record<string, unknown>);
    res.status(201).json({ cargo: created });
  });

  router.delete(
    '/cargo/:id',
    requireAuth,
    requireRole('cargo_owner', 'admin'),
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      db.exec('BEGIN IMMEDIATE');
      try {
        const cargoRow = db.prepare('SELECT * FROM cargo WHERE id = ?').get(req.params.id) as
          | Record<string, unknown>
          | undefined;
        if (!cargoRow) {
          db.exec('ROLLBACK');
          res.status(404).json({ error: 'Cargo shipment not found.' });
          return;
        }
        const cargoItem = mapCargo(cargoRow);
        if (user.role !== 'admin' && cargoItem.ownerId !== user.id) {
          db.exec('ROLLBACK');
          res.status(403).json({ error: 'You can only delete your own shipment records.' });
          return;
        }
        if (db.prepare("SELECT 1 FROM bookings WHERE cargo_id = ? AND coastal_required = 1 AND status != 'Rejected'").get(cargoItem.id)) {
          db.exec('ROLLBACK');
          res.status(409).json({ error: 'Coastal shipment records are retained with their handoff history.' });
          return;
        }
        if (!['Delivered', 'Registered', 'Specialist Review'].includes(cargoItem.status)) {
          db.exec('ROLLBACK');
          res.status(409).json({
            error: 'Active shipments cannot be deleted until the vessel operator marks Goods Reached.',
          });
          return;
        }

        const affectedVoyages = db
          .prepare('SELECT DISTINCT voyage_id FROM bookings WHERE cargo_id = ?')
          .all(cargoItem.id) as Array<{ voyage_id: string }>;

        db.prepare('DELETE FROM bookings WHERE cargo_id = ?').run(cargoItem.id);
        db.prepare('DELETE FROM cargo WHERE id = ?').run(cargoItem.id);

        for (const row of affectedVoyages) {
          const outboundTotals = db
            .prepare(
              `SELECT COALESCE(SUM(weight_tonnes), 0) AS w, COALESCE(SUM(volume_m3), 0) AS v
               FROM bookings
               WHERE voyage_id = ? AND leg = 'outbound'
                 AND status IN ('Confirmed', 'Loading', 'Loaded', 'In Transit', 'Delivered')`
            )
            .get(row.voyage_id) as { w: number; v: number };
          const returnTotals = db
            .prepare(
              `SELECT COALESCE(SUM(weight_tonnes), 0) AS w, COALESCE(SUM(volume_m3), 0) AS v
               FROM bookings
               WHERE voyage_id = ? AND leg = 'return'
                 AND status IN ('Confirmed', 'Loading', 'Loaded', 'In Transit', 'Delivered')`
            )
            .get(row.voyage_id) as { w: number; v: number };
          db.prepare(
            `UPDATE voyages
             SET allocated_tonnes = ?,
                 allocated_volume_m3 = ?,
                 return_allocated_tonnes = ?,
                 return_allocated_volume_m3 = ?
             WHERE id = ?`
          ).run(
            outboundTotals.w,
            outboundTotals.v,
            returnTotals.w,
            returnTotals.v,
            row.voyage_id
          );
        }

        addAuditLog(
          user,
          'CARGO_RECORD_DELETED',
          `Deleted completed shipment "${cargoItem.cargoName}" (${cargoItem.originPort} → ${cargoItem.destinationPort}).`
        );
        db.exec('COMMIT');
        broadcastEvent('bookings');
        broadcastEvent('cargo');
        res.json({ ok: true, id: cargoItem.id });
      } catch (err) {
        db.exec('ROLLBACK');
        res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to delete shipment record.' });
      }
    }
  );

  // Vessels endpoints
  router.get('/vessels', requireAuth, (_req, res) => {
    res.json({ vessels: getAllVessels() });
  });

  router.post('/vessels', requireAuth, requireRole('vessel_operator', 'admin'), (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const {
      vesselName,
      vesselType,
      capacityTonnes,
      capacityVolumeM3,
      supportedCargoTypes,
      refrigerated = false,
      handlingCapabilities,
      homePort,
      availabilityStatus = 'Available',
    } = req.body ?? {};

    if (typeof vesselName !== 'string' || vesselName.trim().length < 2) {
      res.status(400).json({ error: 'Vessel name is required.' });
      return;
    }
    if (typeof vesselType !== 'string' || !vesselType.trim()) {
      res.status(400).json({ error: 'Vessel type is required.' });
      return;
    }
    const weightCap = Number(capacityTonnes);
    const volCap = Number(capacityVolumeM3);
    if (!Number.isFinite(weightCap) || weightCap <= 0 || weightCap > 100000) {
      res.status(400).json({ error: 'Capacity (tonnes) must be greater than zero.' });
      return;
    }
    if (!Number.isFinite(volCap) || volCap <= 0 || volCap > 200000) {
      res.status(400).json({ error: 'Volume capacity (m³) must be greater than zero.' });
      return;
    }
    if (!Array.isArray(supportedCargoTypes) || supportedCargoTypes.length === 0) {
      res.status(400).json({ error: 'Select at least one supported cargo type.' });
      return;
    }
    if (!Array.isArray(handlingCapabilities) || handlingCapabilities.length === 0) {
      res.status(400).json({ error: 'Select at least one handling capability.' });
      return;
    }

    const id = `vessel-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO vessels (id, operator_id, operator_name, vessel_name, vessel_type, capacity_tonnes, capacity_volume_m3, supported_cargo_types, refrigerated, handling_capabilities, home_port, availability_status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      user.id,
      user.organization,
      vesselName.trim(),
      vesselType.trim(),
      weightCap,
      volCap,
      JSON.stringify(supportedCargoTypes),
      refrigerated ? 1 : 0,
      JSON.stringify(handlingCapabilities),
      String(homePort || 'New Mangalore Port'),
      ['Available', 'On Voyage', 'Maintenance'].includes(availabilityStatus) ? availabilityStatus : 'Available',
      now
    );

    addAuditLog(user, 'VESSEL_REGISTERED', `${vesselName.trim()} (${weightCap} t / ${volCap} m³) registered.`);
    broadcastEvent('vessels');
    const vessel = mapVessel(db.prepare('SELECT * FROM vessels WHERE id = ?').get(id) as Record<string, unknown>);
    res.status(201).json({ vessel });
  });

  // Voyages endpoints
  router.get('/voyages', requireAuth, (_req, res) => {
    res.json({ voyages: getAllVoyages() });
  });

  router.post('/voyages/:id/location', requireAuth, requireRole('vessel_operator'), (req: AuthenticatedRequest, res) => {
    const voyage = db.prepare('SELECT status FROM voyages WHERE id = ? AND operator_id = ?')
      .get(req.params.id, req.user!.id);
    if (!voyage) {
      res.status(404).json({ error: 'Voyage unavailable for location sharing.' });
      return;
    }
    if (!['Planned', 'Loading', 'In Transit'].includes(String(voyage.status))) {
      res.status(409).json({ error: 'Location sharing is closed for this voyage.' });
      return;
    }
    const leg: unknown = req.body?.leg;
    const now = Date.now();
    const fix = parseLocationFix(req.body, now);
    if (!fix || (leg !== 'outbound' && leg !== 'return')) {
      res.status(400).json({ error: 'A recent, valid GPS fix and sailing leg are required.' });
      return;
    }
    const latest = db.prepare(`
      SELECT captured_at, received_at FROM vessel_location_reports
      WHERE voyage_id = ? AND leg = ? ORDER BY captured_at DESC LIMIT 1
    `).get(req.params.id, leg);
    if (latest && (fix.capturedAt <= Number(latest.captured_at) ||
        now - Number(latest.received_at) < LOCATION_REPORT_INTERVAL_MS / 2)) {
      res.status(429).json({ error: 'Waiting for a new GPS fix. Try again in a few seconds.' });
      return;
    }
    db.prepare(`
      INSERT INTO vessel_location_reports (voyage_id, leg, latitude, longitude, accuracy, captured_at, received_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(req.params.id, leg, fix.latitude, fix.longitude, fix.accuracy, fix.capturedAt, now);
    db.prepare(`
      DELETE FROM vessel_location_reports WHERE voyage_id = ? AND leg = ? AND captured_at IN (
        SELECT captured_at FROM vessel_location_reports WHERE voyage_id = ? AND leg = ?
        ORDER BY captured_at DESC LIMIT -1 OFFSET ?
      )
    `).run(req.params.id, leg, req.params.id, leg, LOCATION_HISTORY_LIMIT);
    res.status(201).json({ receivedAt: now });
  });

  router.post('/voyages', requireAuth, requireRole('vessel_operator', 'admin'), (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const {
      vesselId,
      originPort,
      destinationPort,
      departureDate,
      arrivalDate,
      returnDepartureDate,
      returnArrivalDate,
      availableCapacityTonnes,
      availableVolumeM3,
    } = req.body ?? {};

    const vesselRow = db.prepare('SELECT * FROM vessels WHERE id = ?').get(String(vesselId)) as
      | Record<string, unknown>
      | undefined;
    if (!vesselRow) {
      res.status(404).json({ error: 'Selected vessel not found.' });
      return;
    }
    const vessel = mapVessel(vesselRow);
    if (vessel.operatorId !== user.id && user.role !== 'admin') {
      res.status(403).json({ error: 'You can only schedule voyages for your own vessels.' });
      return;
    }

    const existingVoyages = getAllVoyages();
    const candidate = {
      vesselId: vessel.id,
      originPort: String(originPort || ''),
      destinationPort: String(destinationPort || ''),
      departureDate: String(departureDate || ''),
      arrivalDate: String(arrivalDate || ''),
      returnDepartureDate: String(returnDepartureDate || ''),
      returnArrivalDate: String(returnArrivalDate || ''),
      availableCapacityTonnes: Number(availableCapacityTonnes),
      availableVolumeM3: Number(availableVolumeM3),
    };

    const portNames = new Set(getAllPorts().map((port) => port.name));
    if (!portNames.has(candidate.originPort) || !portNames.has(candidate.destinationPort)) {
      res.status(400).json({ error: 'Select registered origin and destination ports.' });
      return;
    }
    if ([candidate.departureDate, candidate.arrivalDate, candidate.returnDepartureDate, candidate.returnArrivalDate]
      .some((schedule) => !schedule.includes('T'))) {
      res.status(400).json({ error: 'Enter departure and arrival times for both legs (IST).' });
      return;
    }
    const validation = validateVoyageSchedule(candidate, vessel, existingVoyages);
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const id = `voyage-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO voyages (id, vessel_id, vessel_name, operator_id, origin_port, destination_port, departure_date, arrival_date, return_departure_date, return_arrival_date, available_capacity_tonnes, available_volume_m3, allocated_tonnes, allocated_volume_m3, return_allocated_tonnes, return_allocated_volume_m3, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, 'Planned', ?)`
    ).run(
      id,
      vessel.id,
      vessel.vesselName,
      vessel.operatorId,
      candidate.originPort,
      candidate.destinationPort,
      candidate.departureDate,
      candidate.arrivalDate,
      candidate.returnDepartureDate,
      candidate.returnArrivalDate,
      candidate.availableCapacityTonnes,
      candidate.availableVolumeM3,
      now
    );

    addAuditLog(
      user,
      'VOYAGE_CREATED',
      `${vessel.vesselName}: ${candidate.originPort} → ${candidate.destinationPort} (${candidate.departureDate} to ${candidate.returnArrivalDate}).`
    );
    broadcastEvent('voyages');
    const voyage = mapVoyage(db.prepare('SELECT * FROM voyages WHERE id = ?').get(id) as Record<string, unknown>);
    res.status(201).json({ voyage });
  });

  // Mathematical Cargo Optimization
  router.post('/voyages/:id/optimize', requireAuth, requireRole('vessel_operator', 'admin'), (req: AuthenticatedRequest, res) => {
    const voyageRow = db.prepare('SELECT * FROM voyages WHERE id = ?').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!voyageRow) {
      res.status(404).json({ error: 'Voyage not found.' });
      return;
    }
    const voyage = mapVoyage(voyageRow);
    if (req.user!.role !== 'admin' && voyage.operatorId !== req.user!.id) {
      res.status(403).json({ error: 'Only the assigned vessel operator can optimise this voyage.' });
      return;
    }
    const vesselRow = db.prepare('SELECT * FROM vessels WHERE id = ?').get(voyage.vesselId) as
      | Record<string, unknown>
      | undefined;
    if (!vesselRow) {
      res.status(404).json({ error: 'Associated vessel not found.' });
      return;
    }
    const vessel = mapVessel(vesselRow);
    const ports = getAllPorts();
    const cargo = getAllCargo();
    const bookings = getAllBookings();

    const optimization = optimizeRoundTripVoyage(voyage, vessel, cargo, ports, bookings);
    res.json({ optimization });
  });

  // Approve recommended cargo allocation (confirm immediately as Booked, or send Proposed offer)
  router.post('/voyages/:id/approve', requireAuth, requireRole('vessel_operator', 'admin'), (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const { cargoIds, leg = 'outbound', mode = 'confirm' } = req.body ?? {};
    if (!Array.isArray(cargoIds) || cargoIds.length === 0) {
      res.status(400).json({ error: 'Select at least one recommended cargo item to approve.' });
      return;
    }
    if (leg !== 'outbound' && leg !== 'return') {
      res.status(400).json({ error: 'Invalid leg specified.' });
      return;
    }
    if (mode !== 'confirm' && mode !== 'propose') {
      res.status(400).json({ error: 'Invalid approval mode.' });
      return;
    }

    const confirmImmediately = mode === 'confirm';

    db.exec('BEGIN IMMEDIATE');
    try {
      const voyageRow = db.prepare('SELECT * FROM voyages WHERE id = ?').get(req.params.id) as
        | Record<string, unknown>
        | undefined;
      if (!voyageRow) {
        db.exec('ROLLBACK');
        res.status(404).json({ error: 'Voyage not found.' });
        return;
      }
      const voyage = mapVoyage(voyageRow);
      if (voyage.operatorId !== user.id && user.role !== 'admin') {
        db.exec('ROLLBACK');
        res.status(403).json({ error: 'Only the voyage operator can approve allocations for this voyage.' });
        return;
      }

      const vessel = mapVessel(
        db.prepare('SELECT * FROM vessels WHERE id = ?').get(voyage.vesselId) as Record<string, unknown>
      );
      const ports = getAllPorts();
      const portsByName = new Map(ports.map((p) => [p.name, p]));

      const activeBookings = db
        .prepare("SELECT * FROM bookings WHERE voyage_id = ? AND leg = ? AND status != 'Rejected'")
        .all(voyage.id, leg)
        .map((r) => mapBooking(r as Record<string, unknown>));

      let runningWeight = activeBookings.reduce((sum, b) => sum + b.weightTonnes, 0);
      let runningVolume = activeBookings.reduce((sum, b) => sum + b.volumeM3, 0);
      let newlyConfirmedWeight = 0;
      let newlyConfirmedVolume = 0;

      const createdBookings = [];
      const now = new Date().toISOString();

      for (const rawCargoId of cargoIds) {
        const cargoId = String(rawCargoId);
        const cargoRow = db.prepare('SELECT * FROM cargo WHERE id = ?').get(cargoId) as
          | Record<string, unknown>
          | undefined;
        if (!cargoRow) {
          db.exec('ROLLBACK');
          res.status(404).json({ error: `Cargo ${cargoId} not found.` });
          return;
        }
        const cargo = mapCargo(cargoRow);

        const eligibility = evaluateCargoEligibility(cargo, voyage, vessel, portsByName, leg as BookingLeg);
        if (!eligibility.eligible) {
          db.exec('ROLLBACK');
          res.status(400).json({
            error: `Cannot approve "${cargo.cargoName}": ${eligibility.reasons[0]}`,
          });
          return;
        }

        const existingBooking = db
          .prepare("SELECT id FROM bookings WHERE cargo_id = ? AND (voyage_id = ? OR status != 'Rejected')")
          .get(cargo.id, voyage.id);
        if (existingBooking) {
          db.exec('ROLLBACK');
          res.status(409).json({
            error: `"${cargo.cargoName}" already has an active booking or was previously declined for this voyage.`,
          });
          return;
        }

        if (
          runningWeight + cargo.weightTonnes > voyage.availableCapacityTonnes + 1e-9 ||
          runningVolume + cargo.volumeM3 > voyage.availableVolumeM3 + 1e-9
        ) {
          db.exec('ROLLBACK');
          res.status(400).json({
            error: `Approving "${cargo.cargoName}" would exceed vessel capacity.`,
          });
          return;
        }

        runningWeight += cargo.weightTonnes;
        runningVolume += cargo.volumeM3;

        const bookingId = `bkg-${crypto.randomUUID().slice(0, 8)}`;
        const bookingStatus = confirmImmediately ? 'Confirmed' : 'Proposed';
        const cargoStatus = confirmImmediately ? 'Booked' : 'Proposed';
        const freightQuote = calculateFreightAmountInr({
          weightTonnes: cargo.weightTonnes,
          volumeM3: cargo.volumeM3,
          commodityType: cargo.commodityType,
          temperatureReq: cargo.temperatureReq,
        });

        db.prepare(
          `INSERT INTO bookings (id, voyage_id, cargo_id, owner_id, operator_id, leg, weight_tonnes, volume_m3, status, freight_amount_inr, payment_status, created_at, coastal_required)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Unpaid', ?, ?)`
        ).run(
          bookingId,
          voyage.id,
          cargo.id,
          cargo.ownerId,
          voyage.operatorId,
          leg,
          cargo.weightTonnes,
          cargo.volumeM3,
          bookingStatus,
          freightQuote.totalInr,
          now,
          Number(isCoastalPilotCargo(cargo))
        );

        db.prepare('UPDATE cargo SET status = ? WHERE id = ?').run(cargoStatus, cargo.id);

        if (confirmImmediately) {
          newlyConfirmedWeight += cargo.weightTonnes;
          newlyConfirmedVolume += cargo.volumeM3;
          createNotification(
            cargo.ownerId,
            'Booking Confirmed',
            `${voyage.vesselName} approved and booked ${cargo.weightTonnes} t for "${cargo.cargoName}" (${leg} leg).`
          );
          const portOperators = db
            .prepare("SELECT id FROM users WHERE role = 'port_operator'")
            .all() as { id: string }[];
          for (const po of portOperators) {
            createNotification(
              po.id,
              'Confirmed Cargo Added to Manifest',
              `${cargo.cargoName} (${cargo.weightTonnes} t) confirmed on ${voyage.vesselName}.`
            );
          }
        } else {
          createNotification(
            cargo.ownerId,
            'New Booking Proposal',
            `${voyage.vesselName} proposed ${cargo.weightTonnes} t for "${cargo.cargoName}" (${leg} leg). Please accept or reject.`
          );
        }
        createdBookings.push(bookingId);
      }

      if (confirmImmediately && newlyConfirmedWeight > 0) {
        const curWeight = leg === 'outbound' ? voyage.allocatedTonnes : voyage.returnAllocatedTonnes;
        const curVolume = leg === 'outbound' ? voyage.allocatedVolumeM3 : voyage.returnAllocatedVolumeM3;
        if (
          curWeight + newlyConfirmedWeight > voyage.availableCapacityTonnes + 1e-9 ||
          curVolume + newlyConfirmedVolume > voyage.availableVolumeM3 + 1e-9
        ) {
          db.exec('ROLLBACK');
          res.status(409).json({
            error: 'Vessel capacity has already been filled. Cannot confirm without overloading.',
          });
          return;
        }
        if (leg === 'outbound') {
          db.prepare(
            'UPDATE voyages SET allocated_tonnes = allocated_tonnes + ?, allocated_volume_m3 = allocated_volume_m3 + ? WHERE id = ?'
          ).run(newlyConfirmedWeight, newlyConfirmedVolume, voyage.id);
        } else {
          db.prepare(
            'UPDATE voyages SET return_allocated_tonnes = return_allocated_tonnes + ?, return_allocated_volume_m3 = return_allocated_volume_m3 + ? WHERE id = ?'
          ).run(newlyConfirmedWeight, newlyConfirmedVolume, voyage.id);
        }
      }

      addAuditLog(
        user,
        confirmImmediately ? 'ALLOCATION_CONFIRMED' : 'ALLOCATION_APPROVED',
        `${confirmImmediately ? 'Booked & confirmed' : 'Proposed'} ${createdBookings.length} ${leg} cargo allocation(s) on ${voyage.vesselName}.`
      );
      db.exec('COMMIT');
      broadcastEvent('bookings');
      res.status(201).json({
        approvedCount: createdBookings.length,
        bookingIds: createdBookings,
        status: confirmImmediately ? 'Confirmed' : 'Proposed',
      });
    } catch (err) {
      db.exec('ROLLBACK');
      res.status(500).json({ error: err instanceof Error ? err.message : 'Approval transaction failed.' });
    }
  });

  // Bookings endpoints (transactional acceptance & status progression)
  router.get('/bookings', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ bookings: getBookingsForNetwork(req.user!) });
  });

  router.post('/bookings/:id/receipt', requireAuth, sendBookingReceipt);

  router.get('/bookings/:id/location', requireAuth, (req: AuthenticatedRequest, res) => {
    res.set('Cache-Control', 'private, no-store');
    const booking = db.prepare(`
      SELECT b.voyage_id, b.leg FROM bookings b JOIN voyages v ON v.id = b.voyage_id
      WHERE b.id = ? AND (b.owner_id = ? OR v.operator_id = ?)
        AND b.status IN ('Confirmed', 'Loading', 'Loaded', 'In Transit')
        AND v.status IN ('Planned', 'Loading', 'In Transit')
    `).get(req.params.id, req.user!.id, req.user!.id);
    if (!booking) {
      res.status(404).json({ error: 'Tracking is unavailable for this booking.' });
      return;
    }
    const points = db.prepare(`
      SELECT latitude, longitude, accuracy, captured_at AS capturedAt, received_at AS receivedAt
      FROM vessel_location_reports WHERE voyage_id = ? AND leg = ?
      ORDER BY captured_at DESC LIMIT ?
    `).all(String(booking.voyage_id), String(booking.leg), LOCATION_HISTORY_LIMIT).reverse();
    res.json({ points, serverTime: Date.now() });
  });

  router.post('/bookings/:id/respond', requireAuth, requireRole('cargo_owner', 'admin'), (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const { action } = req.body ?? {};
    if (action !== 'accept' && action !== 'reject') {
      res.status(400).json({ error: 'Action must be "accept" or "reject".' });
      return;
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      const bookingRow = db.prepare('SELECT * FROM bookings WHERE id = ?').get(req.params.id) as
        | Record<string, unknown>
        | undefined;
      if (!bookingRow) {
        db.exec('ROLLBACK');
        res.status(404).json({ error: 'Booking proposal not found.' });
        return;
      }
      const booking = mapBooking(bookingRow);
      if (booking.ownerId !== user.id && user.role !== 'admin') {
        db.exec('ROLLBACK');
        res.status(403).json({ error: 'Only the cargo owner can respond to this booking proposal.' });
        return;
      }
      if (booking.status !== 'Proposed') {
        db.exec('ROLLBACK');
        res.status(409).json({ error: `Booking is already "${booking.status}".` });
        return;
      }

      const voyage = mapVoyage(
        db.prepare('SELECT * FROM voyages WHERE id = ?').get(booking.voyageId) as Record<string, unknown>
      );
      const cargo = mapCargo(
        db.prepare('SELECT * FROM cargo WHERE id = ?').get(booking.cargoId) as Record<string, unknown>
      );

      if (action === 'reject') {
        db.prepare("UPDATE bookings SET status = 'Rejected' WHERE id = ?").run(booking.id);
        db.prepare("UPDATE cargo SET status = 'Registered' WHERE id = ?").run(cargo.id);
        createNotification(
          voyage.operatorId,
          'Booking Proposal Rejected',
          `${cargo.ownerName} declined space for "${cargo.cargoName}" on ${voyage.vesselName}.`
        );
        addAuditLog(user, 'BOOKING_REJECTED', `Rejected booking ${booking.id} for "${cargo.cargoName}".`);
        db.exec('COMMIT');
        broadcastEvent('bookings');
        res.json({ status: 'Rejected' });
        return;
      }

      // Accept: Transactional capacity check to prevent overloading
      const eligibilityError = checkBookingEligibility(booking, cargo, voyage);
      if (eligibilityError) {
        db.exec('ROLLBACK');
        res.status(409).json({ error: eligibilityError });
        return;
      }
      const curWeight = booking.leg === 'outbound' ? voyage.allocatedTonnes : voyage.returnAllocatedTonnes;
      const curVolume = booking.leg === 'outbound' ? voyage.allocatedVolumeM3 : voyage.returnAllocatedVolumeM3;

      if (
        curWeight + booking.weightTonnes > voyage.availableCapacityTonnes + 1e-9 ||
        curVolume + booking.volumeM3 > voyage.availableVolumeM3 + 1e-9
      ) {
        db.exec('ROLLBACK');
        res.status(409).json({
          error: 'Vessel capacity has already been filled. Cannot confirm without overloading.',
        });
        return;
      }

      if (booking.leg === 'outbound') {
        db.prepare(
          'UPDATE voyages SET allocated_tonnes = allocated_tonnes + ?, allocated_volume_m3 = allocated_volume_m3 + ? WHERE id = ?'
        ).run(booking.weightTonnes, booking.volumeM3, voyage.id);
      } else {
        db.prepare(
          'UPDATE voyages SET return_allocated_tonnes = return_allocated_tonnes + ?, return_allocated_volume_m3 = return_allocated_volume_m3 + ? WHERE id = ?'
        ).run(booking.weightTonnes, booking.volumeM3, voyage.id);
      }

      db.prepare("UPDATE bookings SET status = 'Confirmed' WHERE id = ?").run(booking.id);
      db.prepare("UPDATE cargo SET status = 'Booked' WHERE id = ?").run(cargo.id);

      createNotification(
        voyage.operatorId,
        'Booking Confirmed',
        `${cargo.ownerName} accepted ${booking.weightTonnes} t on ${voyage.vesselName} (${booking.leg} leg).`
      );
      const portOperators = db
        .prepare("SELECT id FROM users WHERE role = 'port_operator'")
        .all() as { id: string }[];
      for (const po of portOperators) {
        createNotification(
          po.id,
          'Confirmed Cargo Added to Manifest',
          `${cargo.cargoName} (${booking.weightTonnes} t) confirmed on ${voyage.vesselName}.`
        );
      }
      addAuditLog(
        user,
        'BOOKING_CONFIRMED',
        `Confirmed ${booking.weightTonnes} t for "${cargo.cargoName}" on ${voyage.vesselName} (${booking.leg}).`
      );

      db.exec('COMMIT');
      broadcastEvent('bookings');
      res.json({ status: 'Confirmed' });
    } catch (err) {
      db.exec('ROLLBACK');
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to process booking response.' });
    }
  });

  // Cargo owner checks compatibility and submits a booking request for a specific voyage leg
  router.post('/voyages/:id/apply', requireAuth, requireRole('cargo_owner', 'admin'), (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const { cargoId, leg = 'outbound' } = req.body ?? {};
    if (typeof cargoId !== 'string' || !cargoId.trim()) {
      res.status(400).json({ error: 'Please select a cargo shipment to check and apply.' });
      return;
    }
    if (leg !== 'outbound' && leg !== 'return') {
      res.status(400).json({ error: 'Invalid voyage leg specified.' });
      return;
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      const voyageRow = db.prepare('SELECT * FROM voyages WHERE id = ?').get(req.params.id) as
        | Record<string, unknown>
        | undefined;
      if (!voyageRow) {
        db.exec('ROLLBACK');
        res.status(404).json({ error: 'Voyage not found.' });
        return;
      }
      const voyage = mapVoyage(voyageRow);

      const vesselRow = db.prepare('SELECT * FROM vessels WHERE id = ?').get(voyage.vesselId) as
        | Record<string, unknown>
        | undefined;
      if (!vesselRow) {
        db.exec('ROLLBACK');
        res.status(404).json({ error: 'Vessel not found.' });
        return;
      }
      const vessel = mapVessel(vesselRow);

      const cargoRow = db.prepare('SELECT * FROM cargo WHERE id = ?').get(cargoId.trim()) as
        | Record<string, unknown>
        | undefined;
      if (!cargoRow) {
        db.exec('ROLLBACK');
        res.status(404).json({ error: 'Selected cargo not found.' });
        return;
      }
      const cargo = mapCargo(cargoRow);

      if (cargo.ownerId !== user.id && user.role !== 'admin') {
        db.exec('ROLLBACK');
        res.status(403).json({ error: 'You can only apply with your own registered cargo.' });
        return;
      }

      const existingBooking = db
        .prepare("SELECT id, status FROM bookings WHERE cargo_id = ? AND (voyage_id = ? OR status != 'Rejected')")
        .get(cargo.id, voyage.id) as { id: string; status: string } | undefined;
      if (existingBooking) {
        db.exec('ROLLBACK');
        res.status(409).json({
          error: existingBooking.status === 'Rejected'
            ? 'This shipment was already declined for the selected voyage. Choose another sailing.'
            : `"${cargo.cargoName}" already has an active booking (${existingBooking.status}).`,
        });
        return;
      }

      const ports = getAllPorts();
      const portsByName = new Map(ports.map((p) => [p.name, p]));
      const eligibility = evaluateCargoEligibility(cargo, voyage, vessel, portsByName, leg as BookingLeg);
      if (!eligibility.eligible) {
        db.exec('ROLLBACK');
        res.status(400).json({
          error: eligibility.reasons.join(' · '),
          reasons: eligibility.reasons,
        });
        return;
      }

      const activeLegBookings = db
        .prepare("SELECT * FROM bookings WHERE voyage_id = ? AND leg = ? AND status != 'Rejected'")
        .all(voyage.id, leg)
        .map((r) => mapBooking(r as Record<string, unknown>));

      const committedWeight = activeLegBookings.reduce((sum, b) => sum + b.weightTonnes, 0);
      const committedVolume = activeLegBookings.reduce((sum, b) => sum + b.volumeM3, 0);
      const remWeight = Math.max(0, Math.round((voyage.availableCapacityTonnes - committedWeight) * 100) / 100);
      const remVolume = Math.max(0, Math.round((voyage.availableVolumeM3 - committedVolume) * 100) / 100);

      if (
        committedWeight + cargo.weightTonnes > voyage.availableCapacityTonnes + 1e-9 ||
        committedVolume + cargo.volumeM3 > voyage.availableVolumeM3 + 1e-9
      ) {
        db.exec('ROLLBACK');
        res.status(400).json({
          error: `Insufficient remaining ${leg} capacity: needs ${cargo.weightTonnes} t / ${cargo.volumeM3} m³, but only ${remWeight} t / ${remVolume} m³ remains.`,
        });
        return;
      }

      const bookingId = `bkg-${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      const freightQuote = calculateFreightAmountInr({
        weightTonnes: cargo.weightTonnes,
        volumeM3: cargo.volumeM3,
        commodityType: cargo.commodityType,
        temperatureReq: cargo.temperatureReq,
      });
      db.prepare(
        `INSERT INTO bookings (id, voyage_id, cargo_id, owner_id, operator_id, leg, weight_tonnes, volume_m3, status, freight_amount_inr, payment_status, created_at, coastal_required)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Requested', ?, 'Unpaid', ?, ?)`
      ).run(
        bookingId,
        voyage.id,
        cargo.id,
        cargo.ownerId,
        voyage.operatorId,
        leg,
        cargo.weightTonnes,
        cargo.volumeM3,
        freightQuote.totalInr,
        now,
        Number(isCoastalPilotCargo(cargo))
      );

      db.prepare("UPDATE cargo SET status = 'Requested' WHERE id = ?").run(cargo.id);

      createNotification(
        voyage.operatorId,
        'New Cargo Booking Request',
        `${cargo.ownerName} requested ${cargo.weightTonnes} t on ${voyage.vesselName} (${leg} leg) for "${cargo.cargoName}".`
      );
      addAuditLog(
        user,
        'CARGO_APPLICATION_SUBMITTED',
        `Applied "${cargo.cargoName}" (${cargo.weightTonnes} t) to ${voyage.vesselName} (${leg} leg).`
      );

      db.exec('COMMIT');
      broadcastEvent('bookings');
      const created = db
        .prepare(
          `SELECT b.*, c.cargo_name, c.commodity_type, c.owner_name, c.origin_port, c.destination_port, c.delivery_deadline, v.vessel_name
           FROM bookings b
           JOIN cargo c ON b.cargo_id = c.id
           JOIN voyages v ON b.voyage_id = v.id
           WHERE b.id = ?`
        )
        .get(bookingId) as Record<string, unknown>;
      res.status(201).json({ booking: mapBooking(created) });
    } catch (err) {
      db.exec('ROLLBACK');
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to submit booking application.' });
    }
  });

  // Vessel operator approves or declines a cargo owner's booking request
  router.post(
    '/bookings/:id/operator-respond',
    requireAuth,
    requireRole('vessel_operator', 'admin'),
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      const { action } = req.body ?? {};
      if (action !== 'approve' && action !== 'reject') {
        res.status(400).json({ error: 'Action must be "approve" or "reject".' });
        return;
      }

      db.exec('BEGIN IMMEDIATE');
      try {
        const bookingRow = db.prepare('SELECT * FROM bookings WHERE id = ?').get(req.params.id) as
          | Record<string, unknown>
          | undefined;
        if (!bookingRow) {
          db.exec('ROLLBACK');
          res.status(404).json({ error: 'Booking request not found.' });
          return;
        }
        const booking = mapBooking(bookingRow);
        if (booking.operatorId !== user.id && user.role !== 'admin') {
          db.exec('ROLLBACK');
          res.status(403).json({ error: 'Only the voyage operator can respond to this request.' });
          return;
        }
        if (booking.status !== 'Requested' && booking.status !== 'Proposed') {
          db.exec('ROLLBACK');
          res.status(409).json({ error: `Booking is already "${booking.status}".` });
          return;
        }
        if (booking.status === 'Proposed' && action === 'approve') {
          db.exec('ROLLBACK');
          res.status(409).json({ error: 'This proposal is waiting for the cargo owner to accept it.' });
          return;
        }

        const voyage = mapVoyage(
          db.prepare('SELECT * FROM voyages WHERE id = ?').get(booking.voyageId) as Record<string, unknown>
        );
        const cargo = mapCargo(
          db.prepare('SELECT * FROM cargo WHERE id = ?').get(booking.cargoId) as Record<string, unknown>
        );

        if (action === 'reject') {
          db.prepare("UPDATE bookings SET status = 'Rejected' WHERE id = ?").run(booking.id);
          db.prepare("UPDATE cargo SET status = 'Registered' WHERE id = ?").run(cargo.id);
          createNotification(
            booking.ownerId,
            'Booking Request Declined',
            `${voyage.vesselName} declined your request for "${cargo.cargoName}". Cargo returned to Registered pool.`
          );
          addAuditLog(
            user,
            'BOOKING_REQUEST_DECLINED',
            `Declined cargo request ${booking.id} for "${cargo.cargoName}".`
          );
          db.exec('COMMIT');
          broadcastEvent('bookings');
          res.json({ status: 'Rejected' });
          return;
        }

        const eligibilityError = checkBookingEligibility(booking, cargo, voyage);
        if (eligibilityError) {
          db.exec('ROLLBACK');
          res.status(409).json({ error: eligibilityError });
          return;
        }
        const curWeight = booking.leg === 'outbound' ? voyage.allocatedTonnes : voyage.returnAllocatedTonnes;
        const curVolume = booking.leg === 'outbound' ? voyage.allocatedVolumeM3 : voyage.returnAllocatedVolumeM3;

        if (
          curWeight + booking.weightTonnes > voyage.availableCapacityTonnes + 1e-9 ||
          curVolume + booking.volumeM3 > voyage.availableVolumeM3 + 1e-9
        ) {
          db.exec('ROLLBACK');
          res.status(409).json({
            error: 'Vessel capacity has already been filled. Cannot approve without overloading.',
          });
          return;
        }

        if (booking.leg === 'outbound') {
          db.prepare(
            'UPDATE voyages SET allocated_tonnes = allocated_tonnes + ?, allocated_volume_m3 = allocated_volume_m3 + ? WHERE id = ?'
          ).run(booking.weightTonnes, booking.volumeM3, voyage.id);
        } else {
          db.prepare(
            'UPDATE voyages SET return_allocated_tonnes = return_allocated_tonnes + ?, return_allocated_volume_m3 = return_allocated_volume_m3 + ? WHERE id = ?'
          ).run(booking.weightTonnes, booking.volumeM3, voyage.id);
        }

        db.prepare("UPDATE bookings SET status = 'Confirmed' WHERE id = ?").run(booking.id);
        db.prepare("UPDATE cargo SET status = 'Booked' WHERE id = ?").run(cargo.id);

        createNotification(
          booking.ownerId,
          'Booking Request Approved',
          `${voyage.vesselName} confirmed ${booking.weightTonnes} t for "${cargo.cargoName}" (${booking.leg} leg).`
        );
        const portOperators = db
          .prepare("SELECT id FROM users WHERE role = 'port_operator'")
          .all() as { id: string }[];
        for (const po of portOperators) {
          createNotification(
            po.id,
            'Confirmed Cargo Added to Manifest',
            `${cargo.cargoName} (${booking.weightTonnes} t) confirmed on ${voyage.vesselName}.`
          );
        }
        addAuditLog(
          user,
          'BOOKING_REQUEST_APPROVED',
          `Approved cargo request ${booking.id} (${booking.weightTonnes} t) for "${cargo.cargoName}" on ${voyage.vesselName}.`
        );

        db.exec('COMMIT');
        broadcastEvent('bookings');
        res.json({ status: 'Confirmed' });
      } catch (err) {
        db.exec('ROLLBACK');
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to process request.' });
      }
    }
  );

  router.patch(
    '/bookings/:id/status',
    requireAuth,
    requireRole('port_operator', 'vessel_operator', 'admin'),
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      const { status } = req.body ?? {};
      const validProgression = ['Loading', 'Loaded', 'In Transit', 'Delivered'];
      if (!validProgression.includes(status)) {
        res.status(400).json({ error: 'Invalid shipment status update.' });
        return;
      }

      db.exec('BEGIN IMMEDIATE');
      try {
        const bookingRow = db.prepare('SELECT * FROM bookings WHERE id = ?').get(req.params.id) as
          | Record<string, unknown>
          | undefined;
        if (!bookingRow) {
          db.exec('ROLLBACK');
          res.status(404).json({ error: 'Booking not found.' });
          return;
        }
        const booking = mapBooking(bookingRow);
        if (booking.status === 'Rejected' || booking.status === 'Proposed' || booking.status === 'Requested') {
          db.exec('ROLLBACK');
          res.status(400).json({ error: 'Only confirmed bookings can enter loading or transit.' });
          return;
        }
        if (user.role === 'vessel_operator' && booking.operatorId !== user.id) {
          db.exec('ROLLBACK');
          res.status(403).json({ error: 'Only the assigned vessel operator can update this booking.' });
          return;
        }
        if (booking.status === 'Delivered') {
          db.exec('ROLLBACK');
          if (status === 'Delivered' && user.role === 'vessel_operator') res.json({ status });
          else res.status(409).json({ error: 'This shipment has already reached its destination.' });
          return;
        }
        // A dry-cargo booking can have the coastal flag before a documented handoff exists.
        const operatorArrival = user.role === 'vessel_operator' && status === 'Delivered';
        if (booking.coastalRequired && (!operatorArrival ||
            db.prepare('SELECT 1 FROM coastal_consignments WHERE booking_id = ?').get(booking.id))) {
          db.exec('ROLLBACK');
          res.status(409).json({ error: 'Use the Coastal Consignments workspace to record the documented handoff.' });
          return;
        }
        const cargo = mapCargo(
          db.prepare('SELECT * FROM cargo WHERE id = ?').get(booking.cargoId) as Record<string, unknown>
        );
        if (user.role === 'port_operator') {
          const portName = status === 'Delivered' ? cargo.destinationPort : cargo.originPort;
          const port = getAllPorts().find((entry) => entry.name === portName);
          if (!port || !getAssignedPortIds(user.id).includes(port.id)) {
            db.exec('ROLLBACK');
            res.status(403).json({ error: 'Only staff assigned to this port can record this milestone.' });
            return;
          }
        }

        db.prepare('UPDATE bookings SET status = ?, coastal_required = ? WHERE id = ?')
          .run(status, operatorArrival ? 0 : Number(booking.coastalRequired), booking.id);
        db.prepare('UPDATE cargo SET status = ? WHERE id = ?').run(status, booking.cargoId);

        if (status === 'Loading') {
          db.prepare("UPDATE voyages SET status = 'Loading' WHERE id = ? AND status = 'Planned'").run(booking.voyageId);
        } else if (status === 'In Transit') {
          db.prepare("UPDATE voyages SET status = 'In Transit' WHERE id = ?").run(booking.voyageId);
        }

        createNotification(
          booking.ownerId,
          status === 'Delivered' ? 'Goods Reached Destination' : `Shipment Status: ${status}`,
          status === 'Delivered'
            ? `Your cargo "${cargo.cargoName}" has reached ${cargo.destinationPort}. You can now delete or hold this shipment record.`
            : `Your cargo "${cargo.cargoName}" is now marked as ${status}.`
        );
        addAuditLog(
          user,
          'SHIPMENT_STATUS_UPDATED',
          `"${cargo.cargoName}" updated to ${status === 'Delivered' ? 'Reached Destination' : status}.`
        );
        db.exec('COMMIT');
        broadcastEvent('bookings');
        res.json({ status });
      } catch (err) {
        db.exec('ROLLBACK');
        res.status(500).json({ error: err instanceof Error ? err.message : 'Status update failed.' });
      }
    }
  );

  // Payment profile & freight settlement routes
  router.put(
    '/operator/payment-profile',
    requireAuth,
    requireRole('vessel_operator', 'admin'),
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      const { customQrDataUrl } = req.body ?? {};
      if (customQrDataUrl !== null && (typeof customQrDataUrl !== 'string' || !customQrDataUrl.trim())) {
        res.status(400).json({ error: 'Upload a QR code image or explicitly remove the saved image.' });
        return;
      }

      let sanitizedQrDataUrl: string | null = null;
      if (typeof customQrDataUrl === 'string' && customQrDataUrl.trim().length > 0) {
        const trimmedQr = customQrDataUrl.trim();
        if (!isSafeRasterQrDataUrl(trimmedQr)) {
          res.status(400).json({ error: 'Upload a valid PNG, JPEG, or WebP QR code image.' });
          return;
        }
        const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(trimmedQr);
        if (!match) {
          res.status(400).json({ error: 'Invalid QR code image encoding.' });
          return;
        }
        const mimeKind = match[1];
        const decoded = Buffer.from(match[2], 'base64');
        if (decoded.length === 0 || decoded.length > MAX_QR_IMAGE_BYTES) {
          res.status(400).json({ error: 'QR code image must be under 512 KB.' });
          return;
        }
        const isPng =
          mimeKind === 'png' &&
          decoded.length >= 8 &&
          decoded[0] === 0x89 &&
          decoded[1] === 0x50 &&
          decoded[2] === 0x4e &&
          decoded[3] === 0x47;
        const isJpeg =
          mimeKind === 'jpeg' &&
          decoded.length >= 3 &&
          decoded[0] === 0xff &&
          decoded[1] === 0xd8 &&
          decoded[2] === 0xff;
        const isWebp =
          mimeKind === 'webp' &&
          decoded.length >= 12 &&
          decoded.subarray(0, 4).toString('ascii') === 'RIFF' &&
          decoded.subarray(8, 12).toString('ascii') === 'WEBP';
        if (!isPng && !isJpeg && !isWebp) {
          res.status(400).json({ error: 'Uploaded file does not match PNG, JPEG, or WebP format.' });
          return;
        }
        sanitizedQrDataUrl = trimmedQr;
      }

      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO operator_payment_profiles
           (operator_id, payee_name, upi_id, bank_name, account_number_masked, ifsc_code, preferred_method, custom_qr_data_url, updated_at)
         VALUES (?, ?, '', '', '', '', 'UPI_QR', ?, ?)
         ON CONFLICT(operator_id) DO UPDATE SET
           custom_qr_data_url = excluded.custom_qr_data_url,
           updated_at = excluded.updated_at`
      ).run(user.id, user.organization || user.name, sanitizedQrDataUrl, now);

      addAuditLog(
        user,
        'OPERATOR_PAYMENT_PROFILE_UPDATED',
        sanitizedQrDataUrl ? 'Saved the operator UPI QR image.' : 'Removed the operator UPI QR image.'
      );
      broadcastEvent('payment_profile');
      const profile = mapPaymentProfile(
        db
          .prepare('SELECT * FROM operator_payment_profiles WHERE operator_id = ?')
          .get(user.id) as Record<string, unknown>
      );
      res.json({ profile });
    }
  );

  router.post(
    '/bookings/:id/submit-payment',
    requireAuth,
    requireRole('cargo_owner', 'admin'),
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      const { paymentMethod, paymentReference } = req.body ?? {};
      if (paymentMethod !== 'UPI_QR') {
        res.status(400).json({ error: 'Use the UPI QR code uploaded by the vessel operator.' });
        return;
      }
      if (typeof paymentReference !== 'string' || !isValidUtrReference(paymentReference)) {
        res.status(400).json({
          error: 'Enter a valid 6–30 character UTR or UPI Transaction Reference number.',
        });
        return;
      }

      db.exec('BEGIN IMMEDIATE');
      try {
        const bookingRow = db.prepare('SELECT * FROM bookings WHERE id = ?').get(req.params.id) as
          | Record<string, unknown>
          | undefined;
        if (!bookingRow) {
          db.exec('ROLLBACK');
          res.status(404).json({ error: 'Booking not found.' });
          return;
        }
        const booking = mapBooking(bookingRow);
        if (booking.ownerId !== user.id && user.role !== 'admin') {
          db.exec('ROLLBACK');
          res.status(403).json({ error: 'You can only submit payment for your own bookings.' });
          return;
        }
        if (['Requested', 'Proposed', 'Rejected'].includes(booking.status)) {
          db.exec('ROLLBACK');
          res.status(400).json({ error: 'Payment is available once the vessel operator confirms your booking.' });
          return;
        }
        if (booking.paymentStatus === 'Paid') {
          db.exec('ROLLBACK');
          res.status(409).json({ error: 'Freight payment is already confirmed as Paid.' });
          return;
        }

        const cleanRef = paymentReference.trim().toUpperCase();
        if (booking.paymentStatus === 'Submitted') {
          db.exec('ROLLBACK');
          if (booking.paymentMethod === paymentMethod && booking.paymentReference?.toUpperCase() === cleanRef) {
            res.json({ paymentStatus: 'Submitted', paymentReference: cleanRef });
          } else {
            res.status(409).json({ error: 'A payment reference is already under review for this booking.' });
          }
          return;
        }

        const profile = db.prepare('SELECT custom_qr_data_url FROM operator_payment_profiles WHERE operator_id = ?')
          .get(booking.operatorId) as { custom_qr_data_url: string | null } | undefined;
        if (!isSafeRasterQrDataUrl(profile?.custom_qr_data_url)) {
          db.exec('ROLLBACK');
          res.status(400).json({ error: 'The vessel operator has not uploaded a UPI QR code for this booking.' });
          return;
        }

        const existingReference = db.prepare(
          `SELECT 1 FROM bookings
           WHERE operator_id = ? AND payment_method = ? AND payment_reference = ? COLLATE NOCASE
             AND payment_status IN ('Submitted', 'Paid')`
        ).get(booking.operatorId, paymentMethod, cleanRef);
        if (existingReference) {
          db.exec('ROLLBACK');
          res.status(409).json({ error: 'This payment reference has already been submitted for another booking.' });
          return;
        }

        db.prepare(
          `UPDATE bookings
           SET payment_status = 'Submitted', payment_method = ?, payment_reference = ?
           WHERE id = ?`
        ).run(paymentMethod, cleanRef, booking.id);

        const cargo = mapCargo(
          db.prepare('SELECT * FROM cargo WHERE id = ?').get(booking.cargoId) as Record<string, unknown>
        );
        createNotification(
          booking.operatorId,
          'Freight Payment Submitted',
          `${cargo.ownerName} submitted UPI transaction reference ${cleanRef} for "${cargo.cargoName}". Please verify receipt.`
        );
        addAuditLog(
          user,
          'FREIGHT_PAYMENT_SUBMITTED',
          `Submitted ${paymentMethod} reference ${cleanRef} for "${cargo.cargoName}".`
        );
        db.exec('COMMIT');
        broadcastEvent('bookings');
        res.json({ paymentStatus: 'Submitted', paymentReference: cleanRef });
      } catch (err) {
        db.exec('ROLLBACK');
        res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to submit payment proof.' });
      }
    }
  );

  router.post(
    '/bookings/:id/verify-payment',
    requireAuth,
    requireRole('vessel_operator', 'admin'),
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      const { action } = req.body ?? {};
      if (action !== 'confirm' && action !== 'reject') {
        res.status(400).json({ error: 'Action must be "confirm" or "reject".' });
        return;
      }

      db.exec('BEGIN IMMEDIATE');
      try {
        const bookingRow = db.prepare('SELECT * FROM bookings WHERE id = ?').get(req.params.id) as
          | Record<string, unknown>
          | undefined;
        if (!bookingRow) {
          db.exec('ROLLBACK');
          res.status(404).json({ error: 'Booking not found.' });
          return;
        }
        const booking = mapBooking(bookingRow);
        if (booking.operatorId !== user.id && user.role !== 'admin') {
          db.exec('ROLLBACK');
          res.status(403).json({ error: 'Only the assigned vessel operator can verify this payment.' });
          return;
        }
        if (booking.paymentStatus !== 'Submitted') {
          db.exec('ROLLBACK');
          res.status(409).json({ error: 'No submitted payment proof awaiting verification.' });
          return;
        }

        const cargo = mapCargo(
          db.prepare('SELECT * FROM cargo WHERE id = ?').get(booking.cargoId) as Record<string, unknown>
        );
        const now = new Date().toISOString();

        if (action === 'confirm') {
          db.prepare(
            "UPDATE bookings SET payment_status = 'Paid', paid_at = ? WHERE id = ?"
          ).run(now, booking.id);
          createNotification(
            booking.ownerId,
            'Freight Payment Confirmed',
            `Payment (${booking.paymentReference}) confirmed for "${cargo.cargoName}". Receipt marked Paid.`
          );
          addAuditLog(
            user,
            'FREIGHT_PAYMENT_CONFIRMED',
            `Verified ${booking.paymentMethod ?? 'UPI_QR'} reference ${booking.paymentReference ?? ''} as Paid for "${cargo.cargoName}".`
          );
          db.exec('COMMIT');
          broadcastEvent('bookings');
          res.json({ paymentStatus: 'Paid', paidAt: now });
          return;
        }

        db.prepare(
          "UPDATE bookings SET payment_status = 'Unpaid', payment_method = NULL, payment_reference = NULL, paid_at = NULL WHERE id = ?"
        ).run(booking.id);
        createNotification(
          booking.ownerId,
          'Payment Reference Declined',
          `The submitted UTR for "${cargo.cargoName}" could not be matched. Please verify and re-submit.`
        );
        addAuditLog(
          user,
          'FREIGHT_PAYMENT_REJECTED',
          `Rejected unverified payment reference for "${cargo.cargoName}".`
        );
        db.exec('COMMIT');
        broadcastEvent('bookings');
        res.json({ paymentStatus: 'Unpaid' });
      } catch (err) {
        db.exec('ROLLBACK');
        res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to verify payment.' });
      }
    }
  );

  // Notifications
  router.get('/notifications', requireAuth, (req: AuthenticatedRequest, res) => {
    const notifications = db
      .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 30')
      .all(req.user!.id)
      .map((r) => mapNotification(r as Record<string, unknown>));
    res.json({ notifications });
  });

  router.post('/notifications/read-all', requireAuth, (req: AuthenticatedRequest, res) => {
    db.prepare('UPDATE notifications SET read = 1 WHERE user_id = ?').run(req.user!.id);
    res.json({ ok: true });
  });

  // Admin endpoints
  router.get('/admin/overview', requireAuth, requireRole('admin'), (_req, res) => {
    const users = db
      .prepare('SELECT id, name, email, organization, role, created_at FROM users ORDER BY created_at DESC')
      .all()
      .map((r) => mapUser(r as Record<string, unknown>));
    const logs = db
      .prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 50')
      .all()
      .map((r) => mapAuditLog(r as Record<string, unknown>));
    res.json({ users, logs });
  });

  router.patch('/admin/users/:id/role', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
    const { role } = req.body ?? {};
    if (!['cargo_owner', 'vessel_operator', 'port_operator', 'admin'].includes(role)) {
      res.status(400).json({ error: 'Invalid role.' });
      return;
    }
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, req.params.id);
    if (role !== 'port_operator') {
      db.prepare('DELETE FROM coastal_port_assignments WHERE user_id = ?').run(req.params.id);
    }
    addAuditLog(req.user!, 'USER_ROLE_CHANGED', `Updated ${String(target.email)} role to ${role}.`);
    broadcastEvent('users');
    res.json({ ok: true });
  });

  router.post('/admin/reset-demo', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
    if (!demoAccountsEnabled) {
      res.status(404).json({ error: 'Demo accounts are disabled.' });
      return;
    }
    if (db.prepare('SELECT 1 FROM coastal_consignments LIMIT 1').get()) {
      res.status(409).json({ error: 'This database contains consignment records. Use a separate demo database for resets.' });
      return;
    }
    seedDemoData(true);
    addAuditLog(req.user!, 'DEMO_DATA_RESET', 'Administrator reset all demonstration data to initial baseline.');
    broadcastEvent('reset');
    res.json({ ok: true });
  });

  return router;
}
