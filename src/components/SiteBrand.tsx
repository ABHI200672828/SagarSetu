import { Anchor } from 'lucide-react';

export function SiteBrand({ light = false }: { light?: boolean }) {
  return (
    <a
      href="#top"
      aria-label="Sagar Setu home"
      className={`inline-flex w-fit items-center gap-2.5 rounded-lg font-display text-sm font-extrabold tracking-[0.13em] focus-visible:outline-2 focus-visible:outline-offset-4 ${light ? 'text-white' : 'text-harbor'}`}
    >
      <span className={`grid size-9 place-items-center rounded-xl ${light ? 'bg-buoy text-harbor' : 'bg-harbor text-buoy'}`}>
        <Anchor className="size-[18px]" aria-hidden="true" />
      </span>
      SAGAR SETU
    </a>
  );
}
