import { CAMPAIGN_TEMPLATES } from "@pedilo/domain";
import Link from "next/link";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { cn } from "@/lib/utils";

import { saveCampaign } from "../actions";
import { type CampaignDraft, CampaignForm } from "../campaign-form";
import { campaignOptions } from "../options";

const AR = "-03:00";
const pad = (n: number) => String(n).padStart(2, "0");
const toMinute = (hhmm: string | undefined) => (hhmm ? Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)) : null);

/** Fechas de la plantilla: este año, o el que viene si ya pasaron. */
function templateDates(key: string | undefined, now: Date): { startsAt: string; endsAt: string } {
  const template = CAMPAIGN_TEMPLATES.find((t) => t.key === key);
  if (template?.dates) {
    for (const year of [now.getUTCFullYear(), now.getUTCFullYear() + 1]) {
      const { from, to } = template.dates(year);
      const starts = new Date(`${year}-${pad(from.month)}-${pad(from.day)}T00:00:00${AR}`);
      const ends = new Date(new Date(`${year}-${pad(to.month)}-${pad(to.day)}T00:00:00${AR}`).getTime() + 86_400_000);
      if (ends > now) return { startsAt: starts.toISOString(), endsAt: ends.toISOString() };
    }
  }
  // Sin fecha fija (un partido, la fiesta): desde la próxima hora, por un día.
  const start = new Date(Math.ceil(now.getTime() / 3_600_000) * 3_600_000);
  return { startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 86_400_000).toISOString() };
}

export default function NewCampaignPage({ searchParams }: PageProps<"/campaigns/new">) {
  return (
    <>
      <PageHeader title="Nueva campaña" description="Elegí una plantilla para empezar con el título, las fechas y los tipos de comida cargados, o arrancá de cero." />
      <Suspense fallback={<TableSkeleton rows={4} />}>
        <Templates searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Templates({ searchParams }: { searchParams: PageProps<"/campaigns/new">["searchParams"] }) {
  const raw = (await searchParams).template;
  const key = typeof raw === "string" ? raw : undefined;
  const template = CAMPAIGN_TEMPLATES.find((t) => t.key === key);
  const options = await campaignOptions();
  const bySlug = new Map(options.foodTypes.map((f) => [f.slug, f.id]));
  const draft: CampaignDraft = {
    cityId: options.cities[0]?.id ?? "",
    name: template ? `${template.name} ${new Date().getFullYear()}` : "",
    title: template?.title ?? "",
    subtitle: template?.subtitle ?? null,
    ...templateDates(key, new Date()),
    dailyFromMinute: toMinute(template?.dailyFrom),
    dailyToMinute: toMinute(template?.dailyTo),
    weekdays: [],
    priority: 0,
    sponsorName: null,
    merchantIds: [],
    foodTypeIds: (template?.foodTypes ?? []).flatMap((slug) => bySlug.get(slug) ?? []),
  };

  return (
    <div className="grid gap-6">
      <nav aria-label="Plantillas" className="flex flex-wrap gap-2">
        {[{ key: undefined, name: "De cero" }, ...CAMPAIGN_TEMPLATES].map((t) => (
          <Link
            key={t.key ?? "blank"}
            href={t.key ? `/campaigns/new?template=${t.key}` : "/campaigns/new"}
            aria-current={t.key === key ? "page" : undefined}
            className={cn(
              "rounded-full border px-3 py-1 text-sm transition-colors",
              t.key === key ? "border-foreground bg-foreground text-background" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t.name}
          </Link>
        ))}
      </nav>
      {options.cities.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Primero cargá una ciudad en{" "}
          <Link href="/cities" className="underline">
            Ciudades
          </Link>
          .
        </p>
      ) : (
        <CampaignForm key={key ?? "blank"} action={saveCampaign.bind(null, null)} draft={draft} products={[]} options={options} editing={false} />
      )}
    </div>
  );
}
