import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, Check, ClipboardList, FileText, MapPin, Ship, Users } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useNetworkData } from '../context/NetworkDataContext';
import { apiRequest } from '../lib/api';
import {
  coastalSteps, consignmentFields, handoffFields, isCoastalFieldVisible,
  type CoastalActor, type CoastalField, type CoastalRecord,
} from '../shared/coastal';

const panel = 'min-w-0 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6';
const input = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm focus:border-sky-600 focus:outline-2 focus:outline-sky-600';
const primary = 'inline-flex w-fit items-center gap-2 rounded-lg bg-[#0B1F3A] px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-sky-800 disabled:opacity-50';
const requiredShipmentFields = consignmentFields.filter((field) => !field.additional);
const additionalShipmentFields = consignmentFields.filter((field) => field.additional);
const actorLabels: Record<CoastalActor, string> = {
  carrier: 'Assigned vessel operator', origin: 'Origin port desk',
  destination: 'Destination port desk', receiver: 'Named consignee',
};
const localDate = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
});

interface ConsignmentList {
  records: CoastalRecord[];
  assignedPorts: string[];
}

function CoastalFields({ fields, values, onChange }: {
  fields: readonly CoastalField[];
  values: Record<string, string>;
  onChange: (id: string, value: string) => void;
}) {
  return (
    <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
      {fields.filter((field) => isCoastalFieldVisible(field, values)).map((field) => (
        <label key={field.id} className="block min-w-0 space-y-1.5 text-sm">
          <span className="block font-semibold text-slate-800">{field.label}{field.optional && ' (optional)'}</span>
          {field.options ? (
            <select className={input} value={values[field.id] ?? ''} required={!field.optional} onChange={(event) => onChange(field.id, event.target.value)}>
              <option value="">Select an option</option>
              {field.options.map((option) => <option key={option}>{option}</option>)}
            </select>
          ) : (
            <input
              className={input} type={field.type === 'number' ? 'text' : field.type ?? 'text'}
              inputMode={field.type === 'number' ? 'decimal' : undefined}
              required={!field.optional} maxLength={250} value={values[field.id] ?? ''}
              onChange={(event) => onChange(field.id, event.target.value)}
            />
          )}
          {field.help && <span className="block text-xs leading-relaxed text-slate-600">{field.help}</span>}
        </label>
      ))}
    </div>
  );
}

function ReferenceList({ fields, values }: { fields: readonly CoastalField[]; values: Record<string, string> }) {
  return (
    <dl className="mt-2 grid gap-3 text-sm sm:grid-cols-2">
      {fields.filter(({ id }) => values[id]).map(({ id, label }) => (
        <div key={id} className="min-w-0">
          <dt className="text-xs text-slate-600">{label}</dt>
          <dd className="wrap-anywhere font-medium text-slate-900">{values[id]}</dd>
        </div>
      ))}
    </dl>
  );
}

function ConsignmentDetail({ record, onUpdate }: { record: CoastalRecord; onUpdate: () => Promise<void> }) {
  const { user } = useAuth();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(record.details ?? {});
  const [references, setReferences] = useState<Record<string, string>>({});
  const [attested, setAttested] = useState(false);
  const [invite, setInvite] = useState<{ code: string; expiresAt: string } | null>(null);
  const [copyMessage, setCopyMessage] = useState('');
  const [collector, setCollector] = useState(record.pickup?.collector ?? user?.name ?? '');
  const [issuedPickup, setIssuedPickup] = useState<{ code: string; expiresAt: string; collector: string } | null>(null);
  const [pickupCode, setPickupCode] = useState('');
  const [identityChecked, setIdentityChecked] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const next = coastalSteps[record.events.length];
  const action = record.nextAction;
  const path = `/api/coastal/consignments/${record.id}`;
  const pickupActive = Boolean(record.pickup && Date.parse(record.pickup.expiresAt) > Date.now());
  const claimLink = invite
    ? window.location.origin + window.location.pathname + '#claim?' + new URLSearchParams({ booking: record.id, code: invite.code })
    : '';

  async function copyClaimLink() {
    try {
      await navigator.clipboard.writeText(claimLink);
      setCopyMessage('Link copied.');
    } catch {
      setCopyMessage('Select the link and copy it manually.');
    }
  }

  async function perform(work: () => Promise<void>) {
    setPending(true);
    setError(null);
    try {
      await work();
      await onUpdate();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update the consignment.');
    } finally {
      setPending(false);
    }
  }

  function submitDetails(event: FormEvent) {
    event.preventDefault();
    void perform(async () => {
      await apiRequest(path, { method: 'PUT', body: JSON.stringify({ details: draft }) });
      setEditing(false);
      setInvite(null);
    });
  }

  function submitHandoff(event: FormEvent) {
    event.preventDefault();
    void perform(async () => {
      await apiRequest(path + '/handoffs', {
        method: 'POST', body: JSON.stringify({
          step: action, references, confirmed: attested,
          ...(action === 'released' ? { pickupCode, identityChecked } : {}),
        }),
      });
      setReferences({});
      setAttested(false);
      setPickupCode('');
      setIdentityChecked(false);
    });
  }

  function authorisePickup(event: FormEvent) {
    event.preventDefault();
    void perform(async () => {
      setIssuedPickup(await apiRequest(path + '/pickup', {
        method: 'POST', body: JSON.stringify({ collector }),
      }));
    });
  }

  return (
    <section className="min-w-0 space-y-4" aria-label="Consignment details">
      <div className={panel}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="font-mono text-xs font-semibold text-sky-800">{record.id}</p>
            <h2 className="mt-1 text-xl font-bold text-[#0B1F3A] sm:text-2xl">{record.cargoName}</h2>
            <p className="mt-1 text-sm text-slate-600">{record.commodityType} · {record.weightTonnes} t · {record.vesselName}</p>
          </div>
          <span className={`rounded-full px-3 py-1.5 text-xs font-semibold ${next ? 'bg-sky-50 text-sky-900' : 'bg-teal-50 text-teal-800'}`}>
            {!record.details ? 'Awaiting shipping instructions' : next ? next.title : 'Receipt confirmed'}
          </span>
        </div>
        <p className="mt-4 flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-800">
          <MapPin className="size-4 text-sky-700" aria-hidden="true" />{record.originPort}
          <ArrowRight className="size-4 text-slate-500" aria-hidden="true" />{record.destinationPort}
        </p>
      </div>

      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}

      <section className={panel} aria-labelledby="instructions-title">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 id="instructions-title" className="flex items-center gap-2 font-bold text-slate-900"><FileText className="size-4 text-sky-800" aria-hidden="true" /> Shipping instructions</h3>
          {record.canEdit && !editing && (
            <button type="button" className={primary} onClick={() => { setDraft(record.details ?? { packing: 'Bagged, crated or palletised' }); setEditing(true); }}>
              {record.details ? 'Edit shipping instructions' : 'Enter shipping instructions'}
            </button>
          )}
        </div>
        {editing && record.canEdit ? (
          <form onSubmit={submitDetails} className="mt-4 space-y-4">
            <p className="text-sm text-slate-600">Enter the receiver, collection details and document references to create a private claim link.</p>
            <fieldset disabled={pending}>
              <CoastalFields fields={requiredShipmentFields} values={draft} onChange={(id, value) => setDraft((previous) => ({ ...previous, [id]: value }))} />
              <details className="mt-4 rounded-xl border border-slate-200 p-3">
                <summary className="cursor-pointer text-sm font-semibold text-slate-700">Additional shipment details</summary>
                <div className="mt-3">
                  <CoastalFields fields={additionalShipmentFields} values={draft} onChange={(id, value) => setDraft((previous) => ({ ...previous, [id]: value }))} />
                </div>
              </details>
            </fieldset>
            <div className="flex flex-wrap items-center gap-4">
              <button type="submit" disabled={pending} className={primary}>Save shipping instructions</button>
              <button type="button" disabled={pending} onClick={() => setEditing(false)} className="text-sm font-semibold text-slate-700">Cancel</button>
            </div>
          </form>
        ) : record.details ? (
          <details className="mt-3">
            <summary className="cursor-pointer text-sm font-semibold text-sky-800">View parties, addresses and document references</summary>
            <ReferenceList fields={consignmentFields} values={record.details} />
          </details>
        ) : <p className="mt-3 text-sm text-slate-600">The shipper must record the parties and movement documents before carrier review.</p>}
      </section>

      {record.details && (
        <section className={panel}>
          <h3 className="flex items-center gap-2 font-bold text-slate-900"><Users className="size-4 text-sky-800" aria-hidden="true" /> Destination receiver</h3>
          <p className="mt-2 text-sm text-slate-700">
            {record.details.consignee} · {record.consigneeClaimed ? 'Receiving account linked' : 'Waiting for the named consignee to claim'}
          </p>
          {record.canInvite && (
            <div className="mt-3 space-y-3">
              <button
                type="button" disabled={pending} className={primary}
                onClick={() => void perform(async () => {
                  setInvite(await apiRequest(path + '/invite', { method: 'POST' }));
                  setCopyMessage('');
                })}
              >
                {invite ? 'Replace claim link' : 'Create claim link'}
              </button>
              {invite && (
                <div className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950">
                  <p>Share this link privately with <strong className="wrap-anywhere">{record.details.consigneeEmail}</strong>.</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <input aria-label="Private claim link" className={input + ' min-w-0 flex-1 basis-52'} readOnly value={claimLink} onFocus={(event) => event.target.select()} />
                    <button type="button" className={primary} onClick={() => void copyClaimLink()}>Copy link</button>
                  </div>
                  {copyMessage && <p role="status" className="mt-1 text-xs">{copyMessage}</p>}
                  <details className="mt-2">
                    <summary className="cursor-pointer font-semibold">View manual claim code</summary>
                    <p>Booking <strong>{record.id}</strong></p>
                    <code className="block select-all wrap-anywhere font-semibold">{invite.code}</code>
                  </details>
                  <p className="mt-2 text-xs">Expires {localDate.format(new Date(invite.expiresAt))} IST. A replacement disables this link.</p>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {record.canAuthorisePickup && (
        <section className={panel} aria-label="Pickup authorisation">
          <h3 className="font-bold text-slate-900">Authorise terminal pickup</h3>
          <p className="mt-2 text-sm text-slate-700">Enter your name if you are collecting the goods, or name one person you authorise. The terminal must match their photo ID and pickup code before handing over the cargo.</p>
          <form onSubmit={authorisePickup} className="mt-3 flex flex-wrap items-end gap-3">
            <label className="min-w-0 flex-1 basis-52 text-sm font-semibold">
              Collector’s full name as shown on their photo ID
              <input required minLength={2} maxLength={120} disabled={pending} autoComplete="off" value={collector}
                onChange={(event) => setCollector(event.target.value)} className={input + ' mt-1'} />
            </label>
            <button type="submit" disabled={pending} className={primary}>{pickupActive ? 'Replace pickup code' : 'Generate pickup code'}</button>
          </form>
          {record.pickup && (
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
              <p className="text-slate-700">{record.pickup.collector} · {pickupActive ? `Expires ${localDate.format(new Date(record.pickup.expiresAt))} IST` : 'Code expired'}</p>
              <button type="button" disabled={pending} className="font-semibold text-red-700 underline"
                onClick={() => void perform(async () => {
                  await apiRequest(path + '/pickup', { method: 'DELETE' });
                  setIssuedPickup(null);
                })}
              >
                Revoke pickup
              </button>
            </div>
          )}
          {issuedPickup && pickupActive && issuedPickup.expiresAt === record.pickup?.expiresAt && (
            <div className="mt-3 rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950">
              <p>Share this single-use code privately with <strong className="wrap-anywhere">{issuedPickup.collector}</strong> for booking <strong>{record.id}</strong>.</p>
              <code className="mt-2 block select-all wrap-anywhere text-base font-semibold">{issuedPickup.code}</code>
              <p className="mt-1 text-xs">Copy it now. It is shown only here. Replacing it invalidates the previous code.</p>
            </div>
          )}
        </section>
      )}

      {next && action === next.id && (
        <section className={panel}>
          <h3 className="font-bold text-slate-900">{next.title}</h3>
          {action === 'released' && (
            <p className="mt-2 text-sm text-slate-700">
              {pickupActive && record.pickup
                ? <>Authorised collector: <strong className="wrap-anywhere">{record.pickup.collector}</strong>. Check their photo ID and official release documents before handing over the cargo.</>
                : 'Do not hand over the cargo. Ask the named consignee to generate a current pickup code.'}
            </p>
          )}
          <form onSubmit={submitHandoff} className="mt-4 space-y-4">
            <fieldset disabled={pending || (action === 'released' && !pickupActive)} className="space-y-4">
              <CoastalFields fields={handoffFields[action]} values={references} onChange={(id, value) => setReferences((previous) => ({ ...previous, [id]: value }))} />
              {action === 'released' && (
                <>
                  <label className="block max-w-sm text-sm font-semibold">Pickup code from the collector
                    <input required minLength={16} maxLength={16} autoComplete="off" spellCheck={false}
                      value={pickupCode} onChange={(event) => setPickupCode(event.target.value.trim())}
                      className={input + ' mt-1 font-mono'} />
                  </label>
                  <label className="flex items-start gap-2 text-sm text-slate-700">
                    <input className="mt-1 accent-sky-800" type="checkbox" required checked={identityChecked}
                      onChange={(event) => setIdentityChecked(event.target.checked)} />
                    I checked the collector’s photo ID in person and matched the name to the authorised collector.
                  </label>
                </>
              )}
              <label className="flex items-start gap-2 text-sm text-slate-700">
                <input className="mt-1 accent-sky-800" type="checkbox" required checked={attested} onChange={(event) => setAttested(event.target.checked)} />
                {action === 'received'
                  ? 'I physically received these goods on behalf of the named consignee and have recorded their condition.'
                  : 'I confirm this event and its references against the actual records for this shipment.'}
              </label>
              <button type="submit" className={primary} disabled={pending || !attested || (action === 'released' && (!pickupActive || !identityChecked))}>{next.button}</button>
            </fieldset>
          </form>
        </section>
      )}

      <section className={panel}>
        <h3 className="flex items-center gap-2 font-bold text-slate-900"><ClipboardList className="size-4 text-sky-800" aria-hidden="true" /> Handoff timeline</h3>
        <ol className="mt-4 space-y-3">
          {coastalSteps.map((step, index) => {
            const event = record.events[index];
            return (
              <li key={step.id} className="flex min-w-0 items-start gap-3 rounded-xl bg-slate-50 p-3">
                <span className={`mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold ${event ? 'bg-teal-100 text-teal-800' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}>
                  {event ? <Check className="size-4" aria-label="Recorded" /> : <span aria-hidden="true">{index + 1}</span>}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-900">{step.title}</p>
                  {event ? (
                    <details className="mt-0.5">
                      <summary className="cursor-pointer text-xs text-slate-600">
                        {event.actorName} · {localDate.format(new Date(event.recordedAt))} IST
                      </summary>
                      <ReferenceList fields={handoffFields[step.id]} values={event.references} />
                    </details>
                  ) : <p className="mt-0.5 text-xs text-slate-600">{actorLabels[step.actor]}</p>}
                </div>
              </li>
            );
          })}
        </ol>
      </section>
    </section>
  );
}

export function CoastalView({ claimInvite, onClaimLinkUsed }: {
  claimInvite: { bookingId: string; code: string } | null;
  onClaimLinkUsed: () => void;
}) {
  const { user } = useAuth();
  const { refresh } = useNetworkData();
  const [data, setData] = useState<ConsignmentList | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const [claimId, setClaimId] = useState('');
  const [claimCode, setClaimCode] = useState('');
  const [claiming, setClaiming] = useState(false);
  const [claimMessage, setClaimMessage] = useState<string | null>(null);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const result = await apiRequest<ConsignmentList>('/api/coastal/consignments', { signal });
      if (!signal?.aborted) {
        setData(result);
        setError(null);
      }
    } catch (err) {
      if (!signal?.aborted) setError(err instanceof Error ? err.message : 'Unable to load consignments.');
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    const timer = window.setInterval(() => void load(controller.signal), 8000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [load]);

  async function update() {
    await Promise.all([load(), refresh()]);
  }

  async function claim(event: FormEvent) {
    event.preventDefault();
    if (claiming) return;
    const invitation = claimInvite ?? { bookingId: claimId, code: claimCode };
    setClaiming(true);
    setClaimError(null);
    setClaimMessage(null);
    try {
      await apiRequest('/api/coastal/claim', {
        method: 'POST', body: JSON.stringify(invitation),
      });
      setSelectedId(invitation.bookingId.trim());
      setClaimId('');
      setClaimCode('');
      setClaimMessage('Consignment linked. You can confirm receipt after destination handover.');
      if (claimInvite) onClaimLinkUsed();
      await update();
    } catch (err) {
      setClaimError(err instanceof Error ? err.message : 'Unable to claim this consignment.');
    } finally {
      setClaiming(false);
    }
  }

  const records = data?.records ?? [];
  const selected = records.find((record) => record.id === selectedId) ?? records[0];

  return (
    <div className="space-y-5">
      <header className="rounded-2xl bg-[#0B1F3A] p-5 text-white sm:p-7">
        <h2 className="flex items-center gap-2 text-xl font-bold sm:text-2xl"><Ship className="size-6 text-sky-300" aria-hidden="true" /> Domestic coastal consignments</h2>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-200">
          Follow ordinary dry cargo through an Indian port to its authorised consignee. Record references from the carrier, terminal and applicable official systems as each event happens.
        </p>
        <details className="mt-4 text-sm">
          <summary className="w-fit cursor-pointer font-semibold text-sky-200">Document guide and official sources</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 leading-relaxed text-slate-200">
            <li>Use the invoice, bill of supply or delivery challan for the movement. Record an applicable <a href="https://docs.ewaybillgst.gov.in/" target="_blank" rel="noreferrer" className="underline">GST e-way bill</a> or the reason it does not apply.</li>
            <li>The carrier or agent confirms which <a href="https://upload.indiacode.nic.in/showfile?actid=AC_CEN_2_2_00042_196252_1534829466423&filename=circ14-2016cs.pdf&type=circular" target="_blank" rel="noreferrer" className="underline">coastal Customs procedure</a> and terminal references apply to the sailing.</li>
            <li>Use the carrier’s release documents and the terminal’s gate records for handover. This workspace records references from those systems.</li>
          </ul>
        </details>
      </header>

      {claimInvite && user?.role === 'cargo_owner' && (
        <section className={panel} aria-labelledby="claim-link-heading">
          <h3 id="claim-link-heading" className="font-bold text-slate-900">Claim your cargo</h3>
          <p className="mt-2 text-sm text-slate-600">Booking {claimInvite.bookingId}. You’re signed in as <strong className="wrap-anywhere">{user.email}</strong>.</p>
          <form onSubmit={claim} className="mt-3">
            <button type="submit" disabled={claiming} className={primary}>{claiming ? 'Claiming…' : 'Claim cargo'}</button>
          </form>
          {claimError && <p role="alert" className="mt-2 text-sm text-red-800">{claimError} Sign out and switch accounts if the email above differs from the one the sender entered.</p>}
        </section>
      )}

      {claimInvite && user?.role !== 'cargo_owner' && (
        <p className={panel + ' text-sm text-slate-700'}>Sign out and sign in to the cargo owner account with the email the sender entered to claim this booking.</p>
      )}

      {claimMessage && <p role="status" className={panel + ' text-sm font-semibold text-teal-800'}>{claimMessage}</p>}

      {!claimInvite && user?.role === 'cargo_owner' && (
        <details className={panel}>
          <summary className="cursor-pointer font-bold text-[#0B1F3A]">Claim cargo with a code</summary>
          <p className="mt-2 text-sm text-slate-600">Sign in using the email recorded by the shipper. Enter the booking reference and private code they shared with you.</p>
          <form onSubmit={claim} className="mt-3 flex flex-wrap items-end gap-3">
            <label className="block min-w-0 flex-1 basis-40 text-sm font-semibold">Booking reference
              <input required disabled={claiming} autoComplete="off" value={claimId} onChange={(event) => setClaimId(event.target.value)} className={input + ' mt-1'} />
            </label>
            <label className="block min-w-0 flex-1 basis-40 text-sm font-semibold">Private claim code
              <input required disabled={claiming} autoComplete="off" value={claimCode} onChange={(event) => setClaimCode(event.target.value)} className={input + ' mt-1'} />
            </label>
            <button type="submit" disabled={claiming} className={primary}>Claim consignment</button>
          </form>
          {claimError && <p role="alert" className="mt-2 text-sm text-red-800">{claimError}</p>}
        </details>
      )}

      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {user?.role === 'port_operator' && data && (
        <p className="rounded-xl bg-slate-100 p-3 text-sm text-slate-700">
          {data.assignedPorts.length ? `Assigned ports: ${data.assignedPorts.join(', ')}` : 'Ask an administrator to assign your authorised port before recording a handoff.'}
        </p>
      )}

      {selected ? (
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(15rem,0.7fr)_minmax(0,2fr)]">
          <nav aria-label="Consignments" className={panel}>
            <h3 className="font-bold text-slate-900">Bookings</h3>
            <ul className="mt-3 space-y-2">
              {records.map((record) => (
                <li key={record.id}>
                  <button
                    type="button" onClick={() => setSelectedId(record.id)}
                    aria-current={record.id === selected.id ? 'true' : undefined}
                    className={`w-full rounded-xl px-3 py-2.5 text-left text-sm ${record.id === selected.id ? 'bg-sky-50 font-bold text-sky-950 ring-1 ring-sky-200' : 'text-slate-700 hover:bg-slate-50'}`}
                  >
                    {record.cargoName}
                    <span className="mt-0.5 block font-mono text-xs text-slate-600">{record.id}</span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>
          <ConsignmentDetail key={selected.id} record={selected} onUpdate={update} />
        </div>
      ) : !error && (
        <p className={panel + ' text-sm text-slate-600'}>{data ? 'No consignments are assigned to this account yet.' : 'Loading consignments…'}</p>
      )}
    </div>
  );
}
