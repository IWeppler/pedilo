import type { Campaign } from "@pedilo/api-client";
import { CAMPAIGN_PHASE_LABELS, formatARS } from "@pedilo/domain";
import { formatDateTime } from "@pedilo/web-utils";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";

const WEEKDAYS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** Cuándo se ve, en palabras: «vie y sáb, de 20:00 a 02:00». */
export function whenLabel(c: Pick<Campaign, "weekdays" | "dailyFromMinute" | "dailyToMinute">): string {
  const days = c.weekdays.length === 0 || c.weekdays.length === 7 ? "Todos los días" : c.weekdays.map((d) => WEEKDAYS[d]).join(", ");
  const hours = c.dailyFromMinute == null || c.dailyToMinute == null ? "todo el día" : `de ${hhmm(c.dailyFromMinute)} a ${hhmm(c.dailyToMinute === 1439 ? 1440 : c.dailyToMinute)}`;
  return `${days}, ${hours}`;
}

const pct = (part: number, total: number) => (total > 0 ? `${((part / total) * 100).toLocaleString("es-AR", { maximumFractionDigits: 1 })}%` : "—");

/** Los números de la campaña, en el orden del embudo: se vio → se tocó → se agregó → se pidió. */
export function CampaignStats({ stats }: { stats: Campaign["stats"] }) {
  const items: Array<[string, string, string?]> = [
    ["Vistas", stats.impressions.toLocaleString("es-AR")],
    ["Toques", stats.clicks.toLocaleString("es-AR"), `${pct(stats.clicks, stats.impressions)} de las vistas`],
    ["Agregados al carrito", stats.adds.toLocaleString("es-AR")],
    ["Pedidos", stats.orders.toLocaleString("es-AR"), stats.newCustomers ? `${stats.newCustomers} de clientes nuevos` : undefined],
    ["Ventas", formatARS(stats.salesMinor), stats.discountMinor ? `${formatARS(stats.discountMinor)} en descuentos` : undefined],
  ];
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-5">
      {items.map(([label, value, note]) => (
        <div key={label}>
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="text-base font-semibold tabular-nums">{value}</dd>
          {note && <dd className="text-xs text-muted-foreground">{note}</dd>}
        </div>
      ))}
    </dl>
  );
}

export function CampaignCard({ campaign: c }: { campaign: Campaign }) {
  return (
    <Card>
      <CardContent className="grid gap-4 md:grid-cols-[12rem_1fr]">
        <Link href={`/campaigns/${c.id}`} className="relative aspect-[2/1] overflow-hidden rounded-lg border bg-muted" tabIndex={-1} aria-hidden>
          {/* eslint-disable-next-line @next/next/no-img-element -- imagen de la API */}
          {c.imageUrl ? <img src={c.imageUrl} alt="" className="size-full object-cover" /> : <span className="grid size-full place-items-center text-xs text-muted-foreground">Sin imagen</span>}
        </Link>
        <div className="grid content-start gap-3">
          <div className="grid gap-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <Link href={`/campaigns/${c.id}`} className="font-medium underline-offset-2 hover:underline">
                {c.title}
              </Link>
              <Badge variant={c.phase === "LIVE" ? "default" : "outline"}>{CAMPAIGN_PHASE_LABELS[c.phase]}</Badge>
              {c.sponsorName && <span className="text-xs text-muted-foreground">Con {c.sponsorName}</span>}
            </div>
            <p className="text-sm text-muted-foreground">
              {c.name} · {formatDateTime(c.startsAt)} → {formatDateTime(c.endsAt)} · {whenLabel(c)}
            </p>
          </div>
          {c.phase !== "SCHEDULED" && <CampaignStats stats={c.stats} />}
        </div>
      </CardContent>
    </Card>
  );
}
