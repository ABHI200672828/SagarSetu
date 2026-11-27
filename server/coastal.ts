import crypto from 'node:crypto';
import express, { type Response } from 'express';
import { requireAuth, requireRole, type AuthenticatedRequest } from './auth';
import { db } from './db';
import {
  coastalSteps, consignmentFields, handoffFields, isCoastalFieldVisible, isCoastalPilotCargo,
  type CoastalActor, type CoastalField, type CoastalHandoff, type CoastalRecord, type CoastalStep,
} from '../src/shared/coastal';
import type { BookingStatus, TemperatureRequirement, UserProfile } from '../src/shared/types';

interface RecordRow {
  id: string;
  status: BookingStatus;
  owner_id: string;
  operator_id: string;
  voyage_id: string;
  cargo_id: string;
  cargo_name: string;
  commodity_type: string;
  owner_name: string;
  origin_port: string;
  destination_port: string;
  vessel_name: string;
  weight_tonnes: number;
  is_hazardous: number;
  temperature_req: TemperatureRequirement;
  details_json: string | null;
  consignee_user_id: string | null;
  claim_hash: string | null;
  claim_expires_at: number | null;
  pickup_collector: string | null;
  pickup_expires_at: number | null;
}

const selectRecord = `
  SELECT b.*, c.cargo_name, c.commodity_type, c.owner_name, c.origin_port, c.destination_port,
         c.is_hazardous, c.temperature_req, v.vessel_name, d.details_json, d.consignee_user_id,
         d.claim_hash, d.claim_expires_at, pickup.collector AS pickup_collector,
         pickup.expires_at AS pickup_expires_at
    FROM bookings b JOIN cargo c ON c.id = b.cargo_id JOIN voyages v ON v.id = b.voyage_id
    LEFT JOIN coastal_consignments d ON d.booking_id = b.id
    LEFT JOIN coastal_pickup_authorisations pickup ON pickup.booking_id = b.id
      AND pickup.consignee_user_id = d.consignee_user_id
`;

const bookingStatusAfter: Partial<Record<CoastalStep, BookingStatus>> = {
  gate_in: 'Loading', loaded: 'Loaded', sailed: 'In Transit', received: 'Delivered',
};

const requiredBookingStatus: Record<CoastalStep, BookingStatus> = {
  documents: 'Confirmed', gate_in: 'Confirmed', loaded: 'Loading', sailed: 'Loaded',
  arrived: 'In Transit', released: 'In Transit', received: 'In Transit',
};

class WorkflowError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function atomic<T>(work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function handler(work: (req: AuthenticatedRequest, res: Response, user: UserProfile) => void) {
  return (req: AuthenticatedRequest, res: Response) => {
    try {
      work(req, res, req.user!);
    } catch (err) {
      if (err instanceof WorkflowError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      console.error('Coastal workflow request failed', err);
      res.status(500).json({ error: 'Unable to save or read the consignment.' });
    }
  };
}

function readRecord(id: string): RecordRow {
  const row = db.prepare(selectRecord + ' WHERE b.id = ?').get(id) as RecordRow | undefined;
  if (!row) throw new WorkflowError(404, 'Consignment not found.');
  return row;
}

function readEvents(id: string): CoastalHandoff[] {
  const rows = db.prepare(
    'SELECT step, actor_name, references_json, recorded_at FROM coastal_handoffs WHERE booking_id = ? ORDER BY rowid'
  ).all(id) as Array<{ step: CoastalStep; actor_name: string; references_json: string; recorded_at: string }>;
  return rows.map((row) => ({
    step: row.step, actorName: row.actor_name,
    references: JSON.parse(row.references_json) as Record<string, string>, recordedAt: row.recorded_at,
  }));
}

function canDocumentCargo(row: RecordRow) {
  return isCoastalPilotCargo({
    isHazardous: Boolean(row.is_hazardous),
    temperatureReq: row.temperature_req,
    commodityType: row.commodity_type,
  });
}

function portNames(user: UserProfile): Set<string> {
  if (user.role !== 'port_operator') return new Set();
  const rows = db.prepare(
    'SELECT p.name FROM coastal_port_assignments a JOIN ports p ON p.id = a.port_id WHERE a.user_id = ?'
  ).all(user.id) as Array<{ name: string }>;
  return new Set(rows.map((port) => port.name));
}

function actorCanPerform(actor: CoastalActor, row: RecordRow, user: UserProfile, ports: Set<string>) {
  switch (actor) {
    case 'carrier': return user.role === 'vessel_operator' && row.operator_id === user.id;
    case 'origin': return user.role === 'port_operator' && ports.has(row.origin_port);
    case 'destination': return user.role === 'port_operator' && ports.has(row.destination_port);
    case 'receiver': return user.role === 'cargo_owner' && row.consignee_user_id === user.id;
  }
}

function project(row: RecordRow, user: UserProfile, ports: Set<string>): CoastalRecord {
  const events = readEvents(row.id);
  const next = coastalSteps[events.length];
  const isShipper = user.role === 'cargo_owner' && user.id === row.owner_id;
  const isReceiver = actorCanPerform('receiver', row, user, ports);
  const canRelease = next?.id === 'released' && row.status === 'In Transit';
  const isDestination = actorCanPerform('destination', row, user, ports);
  const pickup = (isReceiver || isDestination) && row.pickup_collector && row.pickup_expires_at
    ? { collector: row.pickup_collector, expiresAt: new Date(row.pickup_expires_at).toISOString() }
    : null;
  return {
    id: row.id,
    cargoName: row.cargo_name, commodityType: row.commodity_type, originPort: row.origin_port,
    destinationPort: row.destination_port, weightTonnes: row.weight_tonnes, vesselName: row.vessel_name,
    consignorOrganization: row.owner_name,
    details: row.details_json ? JSON.parse(row.details_json) as Record<string, string> : null,
    events,
    canEdit: isShipper && row.status === 'Confirmed' && events.length === 0,
    canInvite: isShipper && Boolean(row.details_json) && !row.consignee_user_id && events.length < coastalSteps.length,
    consigneeClaimed: Boolean(row.consignee_user_id),
    canAuthorisePickup: isReceiver && canRelease,
    pickup,
    nextAction: row.details_json && next && row.status === requiredBookingStatus[next.id]
      && actorCanPerform(next.actor, row, user, ports) ? next.id : null,
  };
}

function readFields(input: unknown, fields: readonly CoastalField[]): Record<string, string> {
  const raw = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const values: Record<string, string> = {};
  for (const field of fields) {
    if (!isCoastalFieldVisible(field, values)) continue;
    const candidate = raw[field.id];
    const value = typeof candidate === 'string' ? candidate.trim() : '';
    if (!value && field.optional) continue;
    if (!value || value.length > 250 || (field.options && !field.options.includes(value))) {
      throw new WorkflowError(400, `Check the field “${field.label}”.`);
    }
    if (field.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      throw new WorkflowError(400, 'Enter the recipient’s valid account email.');
    }
    if (field.type === 'date' &&
        (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) ||
          new Date(value).toISOString().slice(0, 10) !== value)) {
      throw new WorkflowError(400, 'Enter a valid movement document date.');
    }
    if (field.type === 'number' && (!/^\d{1,12}(?:\.\d{1,3})?$/.test(value) || Number(value) <= 0)) {
      throw new WorkflowError(400, `Enter a positive number for “${field.label}”.`);
    }
    values[field.id] = field.type === 'email' ? value.toLowerCase() : value;
  }
  return values;
}

function readConsignment(input: unknown): Record<string, string> {
  const values = readFields(input, consignmentFields);
  if ([values.dispatchPin, values.deliveryPin].some((pin) => pin && !/^[1-9]\d{5}$/.test(pin))) {
    throw new WorkflowError(400, 'Enter six digits for any dispatch or delivery PIN code.');
  }
  if (!/^\d+$/.test(values.packages)) throw new WorkflowError(400, 'Enter a whole number of packages.');
  if (values.ewayNumber && !/^\d{12}$/.test(values.ewayNumber)) {
    throw new WorkflowError(400, 'Enter the 12-digit e-way bill number.');
  }
  for (const key of ['consignorGstin', 'consigneeGstin', 'container']) {
    if (values[key]) values[key] = values[key].toUpperCase();
  }
  for (const key of ['consignorGstin', 'consigneeGstin']) {
    if (values[key] && !/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/.test(values[key])) {
      throw new WorkflowError(400, 'Check the GSTIN format.');
    }
  }
  if (values.hsn && !/^(\d{2}|\d{4}|\d{6}|\d{8})$/.test(values.hsn)) {
    throw new WorkflowError(400, 'Copy the numeric HSN code from your movement document.');
  }
  if (values.container && !/^[A-Z]{3}U\d{7}$/.test(values.container)) {
    throw new WorkflowError(400, 'Enter an ISO freight container number, for example ABCU1234567.');
  }
  return values;
}

function hashCode(code: string): string {
  return crypto.createHash('sha256').update(code).digest('hex');
}

function normaliseCollectorName(name: string): string {
  return name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
}

function requirePickupReceiver(row: RecordRow, user: UserProfile) {
  if (row.consignee_user_id !== user.id) {
    throw new WorkflowError(404, 'Consignment is unavailable to this receiving account.');
  }
  if (row.status !== 'In Transit' || coastalSteps[readEvents(row.id).length]?.id !== 'released') {
    throw new WorkflowError(409, 'Pickup can be authorised after arrival and before terminal release.');
  }
}

function verifyPickup(row: RecordRow, collector: string, code: unknown, identityChecked: unknown): string {
  if (identityChecked !== true) {
    throw new WorkflowError(400, 'Check the collector’s photo ID before releasing the cargo.');
  }
  const pickup = db.prepare(
    'SELECT collector, code_hash, expires_at FROM coastal_pickup_authorisations WHERE booking_id = ? AND consignee_user_id = ?'
  ).get(row.id, row.consignee_user_id) as { collector: string; code_hash: string; expires_at: number } | undefined;
  if (!pickup || pickup.expires_at <= Date.now()) {
    throw new WorkflowError(409, 'Ask the consignee for a current pickup authorisation before releasing the cargo.');
  }
  if (normaliseCollectorName(collector) !== normaliseCollectorName(pickup.collector)) {
    throw new WorkflowError(400, 'The name on the photo ID does not match the authorised collector.');
  }
  if (typeof code !== 'string' || !/^[\w-]{16}$/.test(code.trim()) ||
      !crypto.timingSafeEqual(Buffer.from(hashCode(code.trim()), 'hex'), Buffer.from(pickup.code_hash, 'hex'))) {
    throw new WorkflowError(400, 'The pickup code does not match this consignment.');
  }
  return pickup.collector;
}

function audit(user: UserProfile, action: string, details: string) {
  db.prepare('INSERT INTO audit_logs VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(crypto.randomUUID(), user.id, user.name, user.role, action, details, new Date().toISOString());
}

export function createCoastalRouter(broadcast: (resource: string) => void) {
  const router = express.Router();

  router.get('/coastal/consignments', requireAuth, handler((_req, res, user) => {
    res.setHeader('Cache-Control', 'no-store');
    const ports = portNames(user);
    const rows = db.prepare(selectRecord + `
      WHERE (b.coastal_required = 1 OR d.booking_id IS NOT NULL OR b.status = 'Confirmed')
        AND b.status IN ('Confirmed', 'Loading', 'Loaded', 'In Transit', 'Delivered')
        AND (
          ? = 'admin'
          OR (? = 'cargo_owner' AND (b.owner_id = ? OR d.consignee_user_id = ?))
          OR (? = 'vessel_operator' AND b.operator_id = ?)
          OR (? = 'port_operator' AND d.booking_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM coastal_port_assignments a JOIN ports p ON p.id = a.port_id
            WHERE a.user_id = ? AND p.name IN (c.origin_port, c.destination_port)
          ))
        )
      ORDER BY b.created_at DESC
    `).all(user.role, user.role, user.id, user.id, user.role, user.id, user.role, user.id) as unknown as RecordRow[];
    const records = rows.filter((row) => row.details_json || canDocumentCargo(row))
      .map((row) => project(row, user, ports));
    res.json({ records, assignedPorts: [...ports] });
  }));

  router.put('/coastal/consignments/:id', requireAuth, requireRole('cargo_owner'), handler((req, res, user) => {
    const details = readConsignment(req.body?.details);
    atomic(() => {
      const row = readRecord(req.params.id);
      if (row.owner_id !== user.id) throw new WorkflowError(404, 'Consignment not found.');
      if (row.status !== 'Confirmed' || readEvents(row.id).length > 0) {
        throw new WorkflowError(409, 'Documents can be edited until the carrier records its review.');
      }
      if (!canDocumentCargo(row)) {
        throw new WorkflowError(400, 'This pilot accepts ordinary dry cargo. Route hazardous, chemical and temperature controlled goods to a specialist.');
      }
      const previous = row.details_json ? JSON.parse(row.details_json) as Record<string, string> : null;
      const sameReceiver = previous?.consigneeEmail === details.consigneeEmail &&
        previous?.consignee === details.consignee && previous?.consigneeGstin === details.consigneeGstin;
      db.prepare(`
        INSERT INTO coastal_consignments (booking_id, details_json, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(booking_id) DO UPDATE SET details_json = excluded.details_json,
          updated_at = excluded.updated_at,
          consignee_user_id = CASE WHEN ? THEN consignee_user_id END,
          claim_hash = CASE WHEN ? THEN claim_hash END,
          claim_expires_at = CASE WHEN ? THEN claim_expires_at END
      `).run(row.id, JSON.stringify(details), new Date().toISOString(),
        Number(sameReceiver), Number(sameReceiver), Number(sameReceiver));
      db.prepare('UPDATE bookings SET coastal_required = 1 WHERE id = ?').run(row.id);
      audit(user, 'COASTAL_DOCUMENTS_SAVED', `Saved shipment instructions for booking ${row.id}.`);
    });
    broadcast('bookings');
    res.json({ ok: true });
  }));

  router.post('/coastal/consignments/:id/invite', requireAuth, requireRole('cargo_owner'), handler((req, res, user) => {
    const code = crypto.randomBytes(18).toString('base64url');
    const expires = Date.now() + 7 * 24 * 60 * 60 * 1000;
    atomic(() => {
      const row = readRecord(req.params.id);
      if (row.owner_id !== user.id || !row.details_json) throw new WorkflowError(404, 'Consignment not found.');
      if (row.consignee_user_id || row.status === 'Delivered') throw new WorkflowError(409, 'The consignee has already claimed this shipment or receipt was recorded.');
      db.prepare('UPDATE coastal_consignments SET claim_hash = ?, claim_expires_at = ? WHERE booking_id = ?')
        .run(hashCode(code), expires, row.id);
      audit(user, 'COASTAL_CLAIM_CODE_ISSUED', `Issued consignee claim code for ${row.id}.`);
    });
    res.setHeader('Cache-Control', 'no-store').json({ code, expiresAt: new Date(expires).toISOString() });
  }));

  router.post('/coastal/claim', requireAuth, requireRole('cargo_owner'), handler((req, res, user) => {
    const { bookingId, code } = req.body ?? {};
    const rejected = () => new WorkflowError(400, 'Check the booking reference, claim code and receiving account. A new code may be needed.');
    if (typeof bookingId !== 'string' || typeof code !== 'string' || !/^[\w-]{24}$/.test(code.trim())) throw rejected();
    atomic(() => {
      const row = db.prepare(selectRecord + ' WHERE b.id = ?').get(bookingId.trim()) as RecordRow | undefined;
      if (!row?.details_json || !row.claim_hash || !row.claim_expires_at || row.claim_expires_at <= Date.now() ||
          row.consignee_user_id || row.status === 'Delivered') throw rejected();
      const details = JSON.parse(row.details_json) as Record<string, string>;
      const matches = crypto.timingSafeEqual(Buffer.from(hashCode(code.trim()), 'hex'), Buffer.from(row.claim_hash, 'hex'));
      if (!matches || user.email.toLowerCase() !== details.consigneeEmail) throw rejected();
      db.prepare('UPDATE coastal_consignments SET consignee_user_id = ?, claim_hash = NULL, claim_expires_at = NULL WHERE booking_id = ?')
        .run(user.id, row.id);
      audit(user, 'COASTAL_CONSIGNEE_CLAIMED', `Linked receiving account to booking ${row.id}.`);
    });
    broadcast('bookings');
    res.json({ ok: true });
  }));

  router.post('/coastal/consignments/:id/pickup', requireAuth, requireRole('cargo_owner'), handler((req, res, user) => {
    const collector = typeof req.body?.collector === 'string' ? req.body.collector.trim().replace(/\s+/g, ' ') : '';
    if (collector.length < 2 || collector.length > 120 || !/\p{L}/u.test(collector)) {
      throw new WorkflowError(400, 'Enter the individual collector’s full name as shown on their photo ID.');
    }
    const code = crypto.randomBytes(12).toString('base64url');
    const expires = Date.now() + 24 * 60 * 60 * 1000;
    atomic(() => {
      const row = readRecord(req.params.id);
      requirePickupReceiver(row, user);
      db.prepare(`
        INSERT INTO coastal_pickup_authorisations (booking_id, consignee_user_id, collector, code_hash, expires_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(booking_id) DO UPDATE SET consignee_user_id = excluded.consignee_user_id,
          collector = excluded.collector, code_hash = excluded.code_hash, expires_at = excluded.expires_at
      `).run(row.id, user.id, collector, hashCode(code), expires);
      audit(user, 'COASTAL_PICKUP_AUTHORISED', `Authorised pickup for booking ${row.id}.`);
    });
    broadcast('bookings');
    res.setHeader('Cache-Control', 'no-store').json({ code, collector, expiresAt: new Date(expires).toISOString() });
  }));

  router.delete('/coastal/consignments/:id/pickup', requireAuth, requireRole('cargo_owner'), handler((req, res, user) => {
    atomic(() => {
      const row = readRecord(req.params.id);
      requirePickupReceiver(row, user);
      const result = db.prepare('DELETE FROM coastal_pickup_authorisations WHERE booking_id = ?').run(row.id);
      if (result.changes) audit(user, 'COASTAL_PICKUP_REVOKED', `Revoked pickup authorisation for booking ${row.id}.`);
    });
    broadcast('bookings');
    res.json({ ok: true });
  }));

  router.post('/coastal/consignments/:id/handoffs', requireAuth, handler((req, res, user) => {
    const { step, references, confirmed, pickupCode, identityChecked } = req.body ?? {};
    const definition = coastalSteps.find((entry) => entry.id === step);
    if (!definition || confirmed !== true) throw new WorkflowError(400, 'Confirm the recorded event and supply its references.');
    const values = readFields(references, handoffFields[definition.id]);
    if (values.seaEwayNumber && !/^\d{12}$/.test(values.seaEwayNumber)) {
      throw new WorkflowError(400, 'Enter a 12-digit e-way bill number for the sea leg.');
    }
    atomic(() => {
      const row = readRecord(req.params.id);
      if (!row.details_json || !actorCanPerform(definition.actor, row, user, portNames(user))) {
        throw new WorkflowError(403, 'Only the assigned party can record this handoff.');
      }
      const expected = coastalSteps[readEvents(row.id).length];
      if (expected?.id !== definition.id || row.status !== requiredBookingStatus[definition.id]) {
        throw new WorkflowError(409, 'This handoff is out of order or has already been recorded. Refresh the consignment.');
      }
      if (definition.id === 'released') {
        values.collector = verifyPickup(row, values.collector, pickupCode, identityChecked);
        db.prepare('DELETE FROM coastal_pickup_authorisations WHERE booking_id = ?').run(row.id);
        audit(user, 'COASTAL_PICKUP_VERIFIED', `Recorded the collector ID check and used the pickup code for booking ${row.id}.`);
      }
      const now = new Date().toISOString();
      db.prepare('INSERT INTO coastal_handoffs VALUES (?, ?, ?, ?, ?, ?)')
        .run(row.id, definition.id, user.id, user.name, JSON.stringify(values), now);
      const status = bookingStatusAfter[definition.id];
      if (status) {
        db.prepare('UPDATE bookings SET status = ? WHERE id = ?').run(status, row.id);
        db.prepare('UPDATE cargo SET status = ? WHERE id = ?').run(status, row.cargo_id);
      }
      if (definition.id === 'gate_in') {
        db.prepare("UPDATE voyages SET status = 'Loading' WHERE id = ? AND status = 'Planned'").run(row.voyage_id);
      }
      if (definition.id === 'sailed') {
        db.prepare("UPDATE voyages SET status = 'In Transit' WHERE id = ? AND status IN ('Planned', 'Loading')")
          .run(row.voyage_id);
      }
      const notify = db.prepare('INSERT INTO notifications (id, user_id, title, message, created_at) VALUES (?, ?, ?, ?, ?)');
      const targets = new Set([row.owner_id, row.operator_id, row.consignee_user_id]);
      for (const recipient of targets) {
        if (recipient && recipient !== user.id) notify.run(crypto.randomUUID(), recipient, definition.title, `${row.cargo_name} · booking ${row.id}`, now);
      }
      audit(user, 'COASTAL_HANDOFF_RECORDED', `${definition.title} for booking ${row.id}.`);
    });
    broadcast('bookings');
    res.json({ ok: true });
  }));

  router.get('/coastal/port-staff', requireAuth, requireRole('admin'), handler((_req, res) => {
    const staff = db.prepare("SELECT id, name, email, organization FROM users WHERE role = 'port_operator' ORDER BY name").all();
    const grants = db.prepare('SELECT user_id AS userId, port_id AS portId FROM coastal_port_assignments').all();
    res.json({ staff, grants });
  }));

  router.put('/coastal/port-staff', requireAuth, requireRole('admin'), handler((req, res, user) => {
    const { userId, portId, granted } = req.body ?? {};
    if (typeof userId !== 'string' || typeof portId !== 'string' || typeof granted !== 'boolean') {
      throw new WorkflowError(400, 'Choose a port operator and a port.');
    }
    atomic(() => {
      if (!db.prepare("SELECT 1 FROM users WHERE id = ? AND role = 'port_operator'").get(userId) ||
          !db.prepare('SELECT 1 FROM ports WHERE id = ?').get(portId)) {
        throw new WorkflowError(404, 'Port or port operator not found.');
      }
      if (granted) {
        db.prepare('INSERT OR IGNORE INTO coastal_port_assignments VALUES (?, ?)').run(userId, portId);
      } else {
        db.prepare('DELETE FROM coastal_port_assignments WHERE user_id = ? AND port_id = ?').run(userId, portId);
      }
      audit(user, 'COASTAL_PORT_ACCESS_CHANGED', `${granted ? 'Granted' : 'Revoked'} ${portId} access for ${userId}.`);
    });
    broadcast('bookings');
    res.json({ ok: true });
  }));

  return router;
}
