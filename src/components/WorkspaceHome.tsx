import type { ComponentType } from 'react';
import {
  Anchor, ArrowRight, ArrowUpRight, CalendarDays, ClipboardList, Compass, Container,
  FileCheck2, Files, Package, Plus, QrCode, Ship, Users,
} from 'lucide-react';
import harborImage from '../assets/images/port_terminal_operations_1795769660738.jpg';
import { useAuth } from '../context/AuthContext';
import { useEffect, useState } from 'react';
import { useNetworkData } from '../context/NetworkDataContext';
import { SHOW_COASTAL_CONSIGNMENTS } from '../shared/coastal';
import type { Booking, UserProfile, Voyage } from '../shared/types';
import { formatSailingLeg } from '../shared/voyageSchedule';

type Icon = ComponentType<{ className?: string }>;
interface Action {
  title: string;
  description: string;
  tab: string;
  icon: Icon;
}
interface Metric {
  value: number;
  label: string;
  icon: Icon;
}
interface BoardRow {
  id: string;
  name: string;
  detail: string;
  origin?: string;
  destination?: string;
  status: string;
}
interface HomeContent {
  title: string;
  description: string;
  primary: { label: string; tab: string };
  metrics: Metric[];
  board: { title: string; label: string; tab: string; empty: string; rows: BoardRow[] };
  actions: Action[];
}

const formatter = new Intl.NumberFormat('en-IN');
const today = new Intl.DateTimeFormat('en-IN', {
  weekday: 'long', day: 'numeric', month: 'long',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Kolkata',
});

function OperationsClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 5_000);
    return () => window.clearInterval(timer);
  }, []);
  return <time dateTime={now.toISOString()}>{today.format(now)} IST</time>;
}

function bookingRows(bookings: Booking[], voyages: Voyage[]): BoardRow[] {
  return bookings.slice(0, 5).map((booking) => ({
    id: booking.id,
    name: booking.cargoName ?? booking.id,
    detail: [
      booking.vesselName,
      `${formatter.format(booking.weightTonnes)} t`,
      formatSailingLeg(voyages.find((voyage) => voyage.id === booking.voyageId), booking.leg),
    ].filter(Boolean).join(' · '),
    origin: booking.originPort,
    destination: booking.destinationPort,
    status: booking.status,
  }));
}

function voyageRows(voyages: Voyage[]): BoardRow[] {
  return [...voyages]
    .sort((left, right) => left.departureDate.localeCompare(right.departureDate))
    .slice(0, 5)
    .map((voyage) => ({
      id: voyage.id,
      name: voyage.vesselName,
      detail: formatSailingLeg(voyage, 'outbound') ?? '',
      origin: voyage.originPort,
      destination: voyage.destinationPort,
      status: voyage.status,
    }));
}

function getHomeContent(user: UserProfile, data: ReturnType<typeof useNetworkData>): HomeContent {
  const { bookings, cargo, ports, vessels, voyages } = data;
  const activeVoyages = voyages.filter((voyage) => voyage.status !== 'Completed' && voyage.status !== 'Cancelled');
  const activeShipments = (items: Booking[]) => items.filter((item) => ['Confirmed', 'Loading', 'Loaded', 'In Transit'].includes(item.status)).length;

  switch (user.role) {
    case 'cargo_owner': {
      const mine = bookings.filter((booking) => booking.ownerId === user.id);
      const pending = mine.filter((booking) => booking.status === 'Proposed' || booking.status === 'Requested');
      return {
        title: 'Manage your shipments',
        description: 'Find a coastal sailing, track bookings, and follow each consignment through to receipt.',
        primary: { label: 'Register cargo', tab: 'register' },
        metrics: [
          { value: cargo.filter((item) => item.ownerId === user.id).length, label: 'Cargo listings', icon: Package },
          { value: pending.length, label: 'Awaiting confirmation', icon: ClipboardList },
          { value: activeShipments(mine), label: 'Active bookings', icon: Ship },
          { value: mine.filter((item) => item.status === 'Delivered').length, label: 'Delivered', icon: FileCheck2 },
        ],
        board: { title: 'Recent shipments', label: 'Shipment', tab: 'overview', rows: bookingRows(mine, voyages), empty: 'No bookings yet. Browse sailings to find a route for your cargo.' },
        actions: [
          { title: 'Find a sailing', description: 'Check routes and apply for space.', tab: 'voyages', icon: Compass },
          { title: 'Bookings and payments', description: 'Review offers and submit UPI references.', tab: 'overview', icon: QrCode },
          { title: 'Coastal consignments', description: 'Enter documents, track handoffs or claim cargo.', tab: 'coastal', icon: Files },
        ],
      };
    }
    case 'vessel_operator': {
      const mine = bookings.filter((booking) => booking.operatorId === user.id);
      const sailing = activeVoyages.filter((voyage) => voyage.operatorId === user.id);
      const requests = mine.filter((booking) => booking.status === 'Requested').length;
      const payments = mine.filter((booking) => booking.paymentStatus === 'Submitted').length;
      return {
        title: 'Plan your coastal sailings',
        description: 'Match cargo to both legs of a voyage and manage bookings from allocation to delivery.',
        primary: { label: 'Open voyage planner', tab: 'planner' },
        metrics: [
          { value: vessels.filter((vessel) => vessel.operatorId === user.id).length, label: 'Fleet vessels', icon: Ship },
          { value: sailing.length, label: 'Active voyages', icon: Compass },
          { value: requests, label: 'Booking requests', icon: ClipboardList },
          { value: activeShipments(mine), label: 'Active shipments', icon: Container },
        ],
        board: { title: 'Fleet sailing schedule', label: 'Vessel', tab: 'voyages', rows: voyageRows(sailing), empty: 'No active sailings. Create a voyage to begin.' },
        actions: [
          { title: 'Booking requests', description: requests ? `${requests} waiting for your response.` : 'Review cargo applications.', tab: 'bookings', icon: ClipboardList },
          { title: 'Freight payments', description: payments ? `${payments} awaiting verification.` : 'Manage your QR and verify receipts.', tab: 'payments', icon: QrCode },
          { title: 'Coastal consignments', description: 'Review documents and record sailing events.', tab: 'coastal', icon: Files },
        ],
      };
    }
    case 'port_operator':
      return {
        title: 'Coordinate port operations',
        description: 'Review berth readiness, sailing schedules and cargo handoffs.',
        primary: { label: 'View port availability', tab: 'ports' },
        metrics: [
          { value: ports.length, label: 'Ports in workspace', icon: Anchor },
          { value: ports.filter((port) => port.operationalStatus === 'Open').length, label: 'Ports listed as open', icon: FileCheck2 },
          { value: activeVoyages.length, label: 'Active voyages', icon: Ship },
          { value: bookings.filter((booking) => booking.status === 'Loading').length, label: 'Loading bookings', icon: Container },
        ],
        board: { title: 'Network sailing schedule', label: 'Vessel', tab: 'vessels', rows: voyageRows(activeVoyages), empty: 'No active sailings are listed.' },
        actions: [
          { title: 'Port readiness', description: 'Review berth counts and handling equipment.', tab: 'ports', icon: Anchor },
          { title: 'Cargo manifests', description: 'Review confirmed cargo for each sailing.', tab: 'manifests', icon: ClipboardList },
          { title: 'Terminal handoffs', description: 'Record gate-in, loading and release at your assigned ports.', tab: 'coastal', icon: Files },
        ],
      };
    case 'admin':
      return {
        title: 'Oversee the coastal network',
        description: 'Review recorded activity and manage who can operate in the workspace.',
        primary: { label: 'View platform activity', tab: 'activity' },
        metrics: [
          { value: ports.length, label: 'Ports in workspace', icon: Anchor },
          { value: vessels.length, label: 'Registered vessels', icon: Ship },
          { value: activeVoyages.length, label: 'Active voyages', icon: Compass },
          { value: activeShipments(bookings), label: 'Active shipments', icon: Container },
        ],
        board: { title: 'Network sailing schedule', label: 'Vessel', tab: 'activity', rows: voyageRows(activeVoyages), empty: 'No active sailings are listed.' },
        actions: [
          { title: 'Manage users', description: 'Review accounts and workspace roles.', tab: 'users', icon: Users },
          { title: 'Port staff access', description: 'Assign authorised operators to ports.', tab: 'port-staff', icon: Anchor },
          { title: 'Coastal consignments', description: 'Review shipment and handoff records.', tab: 'coastal', icon: Files },
        ],
      };
  }
}

function Status({ value }: { value: string }) {
  const color = ['Confirmed', 'Delivered', 'Completed'].includes(value)
    ? 'bg-emerald-50 text-emerald-800'
    : ['Requested', 'Proposed', 'Loading'].includes(value)
      ? 'bg-amber-50 text-amber-900'
      : value === 'Rejected'
        ? 'bg-red-50 text-red-800'
        : 'bg-slate-100 text-slate-800';
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-bold ${color}`}>
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />{value}
    </span>
  );
}

export function WorkspaceHome({ onSelectTab }: { onSelectTab: (tab: string) => void }) {
  const { user } = useAuth();
  const data = useNetworkData();
  if (!user) return null;
  const content = getHomeContent(user, data);

  return (
    <div className="space-y-5 sm:space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[clamp(1.55rem,2.5vw,2.2rem)] leading-tight font-extrabold tracking-[-0.045em]">Operations overview</h1>
          <p className="mt-1 text-sm text-slate-600">{user.organization}</p>
        </div>
        <p className="flex items-center gap-2 text-sm font-semibold text-slate-600">
          <CalendarDays className="size-4 text-tide" aria-hidden="true" /> <OperationsClock />
        </p>
      </div>

      <section className="workspace-hero relative isolate flex min-h-[270px] flex-col justify-center overflow-hidden rounded-[1.4rem] px-5 py-7 text-white sm:px-8 lg:min-h-[250px] xl:px-10" aria-labelledby="workspace-hero-title">
        <div className="workspace-hero-photo absolute inset-y-0 right-0 -z-20 w-[78%] sm:w-[65%]">
          <img src={harborImage} alt="" fetchPriority="high" className="size-full object-cover object-[66%_55%]" />
        </div>
        <div className="workspace-hero-shade absolute inset-0 -z-10" aria-hidden="true" />
        <div className="max-w-[31rem]">
          <h2 id="workspace-hero-title" className="max-w-[16ch] text-[clamp(2rem,4.15vw,3.45rem)] leading-[1.06] font-extrabold tracking-[-0.055em] text-white">{content.title}</h2>
          <p className="mt-3 max-w-[39ch] text-sm leading-relaxed text-white/85 sm:text-base">{content.description}</p>
          <button type="button" onClick={() => onSelectTab(content.primary.tab)} className="mt-5 inline-flex w-fit cursor-pointer items-center justify-center gap-2.5 rounded-xl bg-buoy px-4 py-2.5 text-sm font-extrabold text-harbor transition-colors hover:bg-white">
            {content.primary.tab === 'register' && <Plus className="size-4" aria-hidden="true" />}
            {content.primary.label} <ArrowRight className="size-4" aria-hidden="true" />
          </button>
        </div>
      </section>

      <dl className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4">
        {content.metrics.map(({ value, label, icon: MetricIcon }) => (
          <div key={label} className="workspace-panel relative flex flex-col-reverse justify-end gap-1 rounded-2xl p-3.5 sm:p-4">
            <dt className="text-xs font-semibold text-slate-600 sm:text-sm">{label}</dt>
            <dd className="font-display text-[clamp(1.55rem,3vw,2.1rem)] leading-[1.1] font-extrabold tracking-tight tabular-nums">
              {data.loading || data.error ? '—' : formatter.format(value)}
            </dd>
            <MetricIcon aria-hidden="true" className="absolute right-3.5 top-3.5 size-4 text-tide sm:size-[18px]" />
          </div>
        ))}
      </dl>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_310px] 2xl:grid-cols-[minmax(0,1fr)_340px]">
        <section className="workspace-panel min-w-0 overflow-hidden rounded-2xl" aria-labelledby="board-title">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5">
            <h2 id="board-title" className="text-lg font-extrabold tracking-tight">{content.board.title}</h2>
            {user.role !== 'admin' && (
              <button type="button" onClick={() => onSelectTab(content.board.tab)} className="inline-flex cursor-pointer items-center gap-1 text-sm font-bold text-tide hover:underline">
                {user.role === 'cargo_owner' ? 'View bookings' : 'View voyages'} <ArrowUpRight className="size-4" aria-hidden="true" />
              </button>
            )}
          </div>
          {content.board.rows.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm sm:min-w-[32rem]">
                <thead className="border-y border-harbor/8 bg-slate-50/80 text-xs text-slate-600">
                  <tr>
                    <th scope="col" className="px-4 py-2.5 font-semibold sm:px-5">{content.board.label}</th>
                    <th scope="col" className="hidden px-3 py-2.5 font-semibold sm:table-cell">Route</th>
                    <th scope="col" className="px-4 py-2.5 font-semibold sm:px-5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {content.board.rows.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50/80">
                      <th scope="row" className="px-4 py-3 font-bold sm:px-5">
                        <span className="block">{row.name}</span>
                        <span className="mt-1 block text-xs font-medium text-slate-600">{row.detail}</span>
                        {row.origin && row.destination && <span className="mt-1 block text-xs leading-relaxed font-medium text-slate-600 sm:hidden">{row.origin} → {row.destination}</span>}
                      </th>
                      <td className="hidden px-3 py-3 text-xs leading-relaxed text-slate-700 sm:table-cell">
                        {row.origin && row.destination ? <>{row.origin} <span className="text-tide">→</span> {row.destination}</> : 'Route unavailable'}
                      </td>
                      <td className="px-4 py-3 sm:px-5"><Status value={row.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="border-t border-slate-100 px-4 py-5 text-sm text-slate-600 sm:px-5">{data.loading ? 'Loading workspace data…' : data.error ? 'Data unavailable.' : content.board.empty}</p>}
        </section>

        <section className="workspace-panel min-w-0 rounded-2xl p-4 sm:p-5" aria-labelledby="actions-title">
          <h2 id="actions-title" className="text-lg font-extrabold tracking-tight">Quick actions</h2>
          <ul className="mt-3 grid gap-2.5 sm:grid-cols-3 xl:grid-cols-1">
            {content.actions.filter(({ tab }) => SHOW_COASTAL_CONSIGNMENTS || tab !== 'coastal').map(({ title, description, tab, icon: ActionIcon }) => (
              <li key={title} className="min-w-0">
                <button type="button" onClick={() => onSelectTab(tab)} className="flex h-full w-full cursor-pointer items-start gap-2.5 rounded-xl border border-harbor/10 px-3 py-3 text-left hover:border-tide/30 hover:bg-sail">
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-tide/9 text-tide"><ActionIcon className="size-4" aria-hidden="true" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-bold">{title}</span>
                    <span className="mt-0.5 block text-xs leading-relaxed text-slate-600">{description}</span>
                  </span>
                  <ArrowUpRight className="mt-1 size-3.5 shrink-0 text-tide" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
