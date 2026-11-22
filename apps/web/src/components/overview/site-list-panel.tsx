"use client";

import { useId, useState } from "react";
import { ChevronDown, ChevronRight, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { DANGER_BANDS, DangerBandGlyph } from "./risk-legend";
import { arrangeSites, summaryLine, type SiteGroup, type SiteRow, type SiteSort } from "./site-rows";

const GROUPS: { group: SiteGroup; label: string }[] = [
  { group: "attention", label: "Needs attention" },
  { group: "watch", label: "Watch" },
  { group: "ok", label: "OK" },
  { group: "not_ranked", label: "Not ranked" },
];
const SORTS: { sort: SiteSort; label: string }[] = [
  { sort: "danger", label: "Danger" },
  { sort: "soonest", label: "Soonest shortfall" },
  { sort: "name", label: "Name" },
];
const BAND_LABEL = Object.fromEntries(DANGER_BANDS.map((b) => [b.band, b.label])) as Record<NonNullable<SiteRow["band"]>, string>;
const CLOSED: Record<SiteGroup, boolean> = { attention: true, watch: false, ok: false, not_ranked: false };
const ALL_OPEN: Record<SiteGroup, boolean> = { attention: true, watch: true, ok: true, not_ranked: true };

// The sort is remembered per browser; storage that is unavailable or blocked means the default.
const SORT_KEY = "pp-overview-sort";
export function readSort(): SiteSort {
  try {
    const stored = window.localStorage.getItem(SORT_KEY);
    return SORTS.find((s) => s.sort === stored)?.sort ?? "danger";
  } catch {
    return "danger";
  }
}
export function saveSort(sort: SiteSort) {
  try {
    window.localStorage.setItem(SORT_KEY, sort);
  } catch {
    // Not remembered; the sort still applies to this page view.
  }
}

type Props = {
  rows: SiteRow[];
  /** Controlled, so the map can dim the sites the search leaves out. */
  query: string;
  onQueryChange(query: string): void;
  /** Controlled, so the site panel's Prev/Next follow the list's order (W5A-06). */
  sort: SiteSort;
  onSortChange(sort: SiteSort): void;
  selectedId: string | null;
  /** The map's select handler: `opener` is the activated row, so a panel can return focus to it. */
  onSelect(id: string, opener: HTMLElement): void;
  /** False for a ranked row whose location isn't listed (the location list failed); its row can't open a panel. */
  canSelect?(id: string): boolean;
};

/**
 * The Overview's site list (spec §4.4): a summary line, search, a remembered sort, and the band groups (Needs attention
 * open; Watch, OK and Not ranked collapsed with a count). Each row is a button with the band's shape and its text for
 * screen readers, the site name, and one line on the driving product in its own unit.
 */
export function SiteListPanel({ rows, query, onQueryChange, sort, onSortChange, selectedId, onSelect, canSelect = () => true }: Props) {
  // With no forecast nothing is ranked (spec §4.12): Not ranked opens, and there is no summary (it would read as an
  // all-clear) and no sort by danger.
  const anyRanked = rows.some((r) => r.group !== "not_ranked");
  const [open, setOpen] = useState(anyRanked ? CLOSED : ALL_OPEN);
  // A site chosen elsewhere (a marker, or the panel's Prev/Next) opens its group, so its row can take focus back.
  const [shownId, setShownId] = useState(selectedId);
  if (selectedId !== shownId) {
    setShownId(selectedId);
    const group = rows.find((r) => r.locationId === selectedId)?.group;
    if (group && !open[group]) setOpen((o) => ({ ...o, [group]: true }));
  }
  const id = useId();
  const groups = arrangeSites(rows, { sort, query });
  const matches = Object.values(groups).reduce((n, list) => n + list.length, 0);
  const { headline, note } = summaryLine(rows);
  const searching = query.trim() !== "";

  return (
    <section aria-label="Sites" className="grid min-w-0 content-start gap-3">
      {anyRanked && <div className="grid gap-1">
        <p className="font-serif text-[22px] leading-tight font-medium">{headline}</p>
        {/* The sort shares the horizon line, so the first rows stay in the first view at 1280×720. */}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <p className="text-[13px] text-muted-foreground">Next 7 days{note && ` · ${note}`}</p>
          <div className="flex items-center gap-2 text-sm">
            <span id={`${id}-sort`} className="font-semibold text-muted-foreground">Sort</span>
            <Select value={sort} onValueChange={(value) => onSortChange(value as SiteSort)}>
              <SelectTrigger size="sm" aria-labelledby={`${id}-sort ${id}-sort-value`} className="rounded-full border-transparent bg-pp-tint font-semibold shadow-none dark:bg-pp-tint">
                <SelectValue id={`${id}-sort-value`} />
              </SelectTrigger>
              <SelectContent>
                {SORTS.map((s) => <SelectItem key={s.sort} value={s.sort}>{s.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>}
      <div className="relative">
        <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input type="search" aria-label="Search sites or product codes" placeholder="Search sites or product codes" value={query}
          // Searching opens every group, so a match in a collapsed group is never hidden.
          onChange={(event) => { if (!searching && event.target.value.trim()) setOpen(ALL_OPEN); onQueryChange(event.target.value); }}
          className="h-11 rounded-full border-transparent bg-pp-tint pr-4 pl-10 shadow-none dark:bg-pp-tint" />
      </div>
      <p role="status" className="sr-only">{searching ? `${matches} of ${rows.length} sites match` : ""}</p>
      {searching && matches === 0 && <p className="text-sm text-muted-foreground">No site name or product code matches “{query.trim()}”.</p>}

      <div className="grid">
        {GROUPS.filter(({ group }) => groups[group].length > 0).map(({ group, label }) => {
          const expanded = open[group];
          const Chevron = expanded ? ChevronDown : ChevronRight;
          return (
            <div key={group} className="border-t border-border first:border-t-0">
              <h3>
                <button type="button" aria-expanded={expanded} aria-controls={`${id}-${group}`} onClick={() => setOpen((o) => ({ ...o, [group]: !o[group] }))}
                  className="flex min-h-11 w-full items-center justify-between gap-2 rounded-md px-1 text-[11.5px] font-bold tracking-[0.14em] text-muted-foreground uppercase hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
                  <span>{label}</span>
                  <span className="inline-flex items-center gap-1 tabular-nums">{groups[group].length}<Chevron aria-hidden="true" className="size-4" /></span>
                </button>
              </h3>
              <ul id={`${id}-${group}`} aria-label={label} hidden={!expanded}>
                {groups[group].map((row) => (
                  <li key={row.locationId}>
                    <SiteRowButton row={row} selected={row.locationId === selectedId} disabled={!canSelect(row.locationId)} onSelect={onSelect} />
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function SiteRowButton({ row, selected, disabled, onSelect }: { row: SiteRow; selected: boolean; disabled: boolean; onSelect: Props["onSelect"] }) {
  // The band's text joins the visible name and subtitle for screen readers (an sr-only span splits the name in Chrome).
  const name = `${row.name}, ${row.band ? BAND_LABEL[row.band] : "Not ranked"}. ${row.subtitle}${row.onMap ? "" : ". Not on the map"}`;
  return (
    <button type="button" aria-label={name} aria-current={selected || undefined} disabled={disabled} data-site-id={row.locationId} onClick={(event) => onSelect(row.locationId, event.currentTarget)}
      className={cn("flex min-h-14 w-full items-start gap-2.5 border-t border-border px-1 py-3 text-left hover:bg-pp-tint focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:cursor-default disabled:hover:bg-transparent",
        selected && "bg-pp-tint")}>
      <span className="mt-1 inline-flex"><SiteBandGlyph band={row.band} /></span>
      <span className="grid min-w-0">
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-serif text-base font-medium">{row.name}</span>
          {!row.onMap && <span className="text-xs text-muted-foreground">Not on the map</span>}
        </span>
        <span className="text-[13px] text-muted-foreground">{row.subtitle}</span>
      </span>
    </button>
  );
}

/** The band's shape; a square for a site that is not ranked. */
export function SiteBandGlyph({ band }: { band: SiteRow["band"] }) {
  return band ? <DangerBandGlyph band={band} /> : (
    <svg width={14} height={14} viewBox="0 0 14 14" aria-hidden="true" data-band-shape="square" className="shrink-0"><rect x="2" y="2" width="10" height="10" fill="var(--pp-surface)" stroke="var(--pp-ink-muted)" strokeWidth="1.5" /></svg>
  );
}
