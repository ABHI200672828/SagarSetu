import { useEffect, useState } from 'react';
import { Anchor, ArrowDown, ArrowRight, ClipboardCheck, Compass, MapPin, Package, Ship } from 'lucide-react';
import heroImage from '../assets/images/hero_coastal_vessel_1795769660317.jpg';
import cargoImage from '../assets/images/cargo_consolidation_deck_1795769660164.jpg';
import portImage from '../assets/images/port_terminal_operations_1795769660738.jpg';
import { SiteBrand } from './SiteBrand';

interface PublicOverview {
  ports: Array<{ id: string }>;
  activeVoyages: number;
  registeredCargo: number;
  registeredVessels: number;
}

const workflow = [
  { icon: Package, title: 'List your cargo', description: 'Add the shipment dimensions, handling requirements, and delivery window.' },
  { icon: Compass, title: 'Find a sailing', description: 'Match cargo to compatible vessels and check space on the outbound and return legs.' },
  { icon: ClipboardCheck, title: 'Confirm the booking', description: 'Agree on an allocation and track the booking from confirmation through delivery.' },
];

export function LandingPage() {
  const [overview, setOverview] = useState<PublicOverview | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/public/overview', { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: PublicOverview | null) => {
        if (!controller.signal.aborted && data) setOverview(data);
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const metrics = overview && [
    { label: 'Ports in the network', value: overview.ports.length },
    { label: 'Voyages listed', value: overview.activeVoyages },
    { label: 'Cargo listings', value: overview.registeredCargo },
    { label: 'Registered vessels', value: overview.registeredVessels },
  ];

  return (
    <div id="top" className="min-h-screen bg-sail text-harbor">
      <header className="border-b border-harbor/10 bg-sail">
        <div className="mx-auto flex min-h-18 max-w-7xl items-center justify-between gap-4 px-5 sm:px-8 lg:px-10">
          <SiteBrand />
          <nav aria-label="Main navigation" className="hidden items-center gap-8 text-sm font-semibold text-harbor/75 md:flex">
            <a className="hover:text-tide" href="#how-it-works">How it works</a>
            <a className="hover:text-tide" href="#voyage-planner">Voyage planner</a>
            <a className="hover:text-tide" href="#ports">Ports</a>
          </nav>
          <a
            href="#login"
            className="inline-flex items-center gap-2 rounded-full bg-harbor px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-tide focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-tide sm:px-5"
          >
            Log in <ArrowRight className="size-4" aria-hidden="true" />
          </a>
        </div>
      </header>

      <main>
        <section aria-labelledby="hero-title" className="mx-auto max-w-7xl px-5 pt-8 pb-10 sm:px-8 sm:pt-12 lg:px-10 lg:pt-10">
          <div className="grid overflow-hidden rounded-[1.75rem] bg-harbor text-white lg:grid-cols-[0.93fr_1.07fr]">
            <div className="relative flex flex-col justify-center px-6 py-11 sm:px-12 sm:py-14 lg:min-h-[510px] lg:py-12">
              <p className="mb-5 flex items-center gap-2 text-xs font-bold tracking-[0.13em] text-buoy uppercase">
                <MapPin className="size-4 shrink-0" aria-hidden="true" /> India’s west coast
              </p>
              <h1 id="hero-title" className="max-w-[10ch] text-[clamp(2.8rem,5.75vw,5rem)] leading-[1.03] font-extrabold tracking-[-0.065em]">
                Coastal freight, <span className="text-buoy">connected.</span>
              </h1>
              <p className="mt-6 max-w-[39ch] text-base leading-relaxed text-white/80">
                Book space on coastal vessels, combine compatible shipments, and fill return sailings across one shared network.
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4">
                <a href="#login" className="inline-flex items-center gap-3 rounded-full bg-buoy px-6 py-3 text-sm font-extrabold text-harbor transition-colors hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-buoy">
                  Log in <ArrowRight className="size-4" aria-hidden="true" />
                </a>
                <a href="#how-it-works" className="inline-flex items-center gap-2 rounded-sm text-sm font-semibold text-white/85 transition-colors hover:text-buoy focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-buoy">
                  How it works <ArrowDown className="size-4" aria-hidden="true" />
                </a>
              </div>
            </div>

            <figure className="relative isolate min-h-[310px] overflow-hidden bg-tide sm:min-h-[390px] lg:min-h-full">
              <img
                src={heroImage}
                alt="A cargo vessel sailing past a wooded Indian coastline"
                fetchPriority="high"
                className="absolute inset-0 size-full object-cover object-[39%_center]"
              />
              <div className="absolute inset-0 bg-linear-to-t from-harbor/85 via-transparent to-transparent" aria-hidden="true" />
              <figcaption className="absolute inset-x-4 bottom-4 flex items-center gap-3 rounded-2xl border border-white/25 bg-harbor/85 p-3.5 backdrop-blur-md sm:inset-x-6 sm:bottom-6 sm:p-4">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-white/10 text-buoy">
                  <Ship className="size-5" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-white/75">Demo corridor</p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm font-bold text-white">
                    Mangaluru <ArrowRight className="size-3.5 text-buoy" aria-hidden="true" /> Kochi
                  </p>
                </div>
              </figcaption>
            </figure>
          </div>

          {metrics && (
            <dl className="mt-5 grid grid-cols-2 overflow-hidden rounded-2xl border border-harbor/10 bg-white md:grid-cols-4">
              {metrics.map(({ label, value }, index) => (
                <div key={label} className={`flex flex-col-reverse gap-1 border-harbor/10 px-5 py-4 even:border-l sm:px-7 sm:py-5 md:not-first:border-l ${index > 1 ? 'border-t md:border-t-0' : ''}`}>
                  <dt className="text-xs font-semibold text-harbor/75 sm:text-sm">{label}</dt>
                  <dd className="font-display text-2xl leading-none font-extrabold tracking-tight tabular-nums sm:text-3xl">{value}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>

        <section id="how-it-works" aria-labelledby="workflow-title" className="border-y border-harbor/10 bg-white">
          <div className="mx-auto max-w-7xl px-5 py-12 sm:px-8 sm:py-16 lg:px-10">
            <div className="mb-8">
              <h2 id="workflow-title" className="text-3xl font-extrabold tracking-[-0.045em] sm:text-4xl">From cargo to confirmed sailing</h2>
            </div>
            <div className="grid gap-4 md:grid-cols-3">
              {workflow.map(({ icon: Icon, title, description }) => (
                <article key={title} className="rounded-2xl border border-harbor/10 bg-sail p-6">
                  <span className="mb-5 grid size-11 place-items-center rounded-xl bg-tide/10 text-tide"><Icon className="size-5" aria-hidden="true" /></span>
                  <h3 className="text-lg font-extrabold tracking-tight">{title}</h3>
                  <p className="mt-2 max-w-[34ch] text-sm leading-relaxed text-harbor/75">{description}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <div className="mx-auto grid max-w-7xl gap-5 px-5 py-12 sm:px-8 sm:py-16 lg:grid-cols-2 lg:px-10">
          <article id="voyage-planner" className="overflow-hidden rounded-2xl border border-harbor/10 bg-white">
            <img src={cargoImage} alt="Pallets and crates staged for a coastal shipment" loading="lazy" className="aspect-[16/8] w-full object-cover" />
            <div className="p-6 sm:p-8">
              <h2 className="flex items-center gap-2.5 text-xl font-extrabold tracking-tight"><Compass className="size-5 text-tide" aria-hidden="true" /> Voyage planner</h2>
              <p className="mt-2 max-w-[55ch] text-sm leading-relaxed text-harbor/75">
                Build a cargo mix that fits the vessel’s weight, volume, and handling limits. Look for return cargo in the same planning workflow.
              </p>
            </div>
          </article>
          <article id="ports" className="overflow-hidden rounded-2xl border border-harbor/10 bg-white">
            <img src={portImage} alt="Cranes and cargo at a coastal port terminal" loading="lazy" className="aspect-[16/8] w-full object-cover" />
            <div className="p-6 sm:p-8">
              <h2 className="flex items-center gap-2.5 text-xl font-extrabold tracking-tight"><Anchor className="size-5 text-tide" aria-hidden="true" /> Port coordination</h2>
              <p className="mt-2 max-w-[55ch] text-sm leading-relaxed text-harbor/75">
                Check berth availability, cargo handling facilities, and loading readiness before confirming an allocation.
              </p>
            </div>
          </article>
        </div>
      </main>

      <footer className="border-t border-harbor/10 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-5 px-5 py-7 sm:px-8 lg:px-10">
          <SiteBrand />
          <p className="order-last w-full text-xs text-harbor/70 md:order-0 md:w-auto">Port and corridor data shown for demonstration.</p>
          <a href="#create-account" className="rounded-sm text-sm font-bold text-tide hover:underline">Create an account</a>
        </div>
      </footer>
    </div>
  );
}
