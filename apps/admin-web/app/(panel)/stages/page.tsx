import { INTEREST_AUDIENCES, type InterestAudience, surveyStageIndex } from "@pedilo/domain";
import Link from "next/link";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { adminCall } from "@/lib/api";
import { shortDate } from "@/lib/day";
import { cn } from "@/lib/utils";

import { Decision } from "./decision";
import { MerchantSetup, Sales } from "./evidence";
import { Goals } from "./goals";
import { Money } from "./money";
import { SharePanel } from "./share-panel";
import { SponsorLinks } from "./sponsor-links";
import { measures, type Stage, stageState } from "./stage-type";
import { Stepper } from "./stepper";
import { SurveyResults } from "./survey-results";
import { Weeks } from "./weeks";

// La página queda síncrona: los datos se leen dentro de <Suspense> (cacheComponents).
export default function StagesPage({ searchParams }: PageProps<"/stages">) {
  return (
    <>
      <PageHeader
        title="Etapas"
        description="Si cada etapa cumple sus metas, cuánta plata lleva y qué se decidió."
        actions={
          <>
            <Link href="/stages/plan" className={cn(buttonVariants({ variant: "outline" }), "max-sm:h-11")}>
              Gastos y plan
            </Link>
            <SharePanel>
              <Suspense fallback={<TableSkeleton rows={2} />}>
                <SponsorLinks />
              </Suspense>
            </SharePanel>
          </>
        }
      />
      <Suspense fallback={<TableSkeleton rows={8} />}>
        <Stages searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const AR_TZ = "America/Argentina/Buenos_Aires";

async function Stages({ searchParams }: { searchParams: PageProps<"/stages">["searchParams"] }) {
  const params = await searchParams;
  const audience = INTEREST_AUDIENCES.find((a) => a === params.audience) ?? "CUSTOMER";
  const { plan, weeks, merchants } = await adminCall((api) => api.GET("/v1/admin/launch-progress"));
  const surveys = (href: (a: InterestAudience) => string) => (
    <Evidence title="Qué contestaron" note="Es lo que dicen que harían, no pedidos reales. Contesta quien quiere: no representa a toda la ciudad. Están todas las respuestas, también las que llegaron después de la etapa.">
      <SurveyResults audience={audience} href={href} />
      <Weeks title="Encuestados por semana" description="Clientes, comercios y repartidores que contestaron en la web" weeks={weeks} />
    </Evidence>
  );
  if (!plan) {
    return (
      <div className="grid gap-8">
        <p className="rounded-xl border px-4 py-8 text-center text-sm text-muted-foreground">
          Todavía no cargaste el plan. En{" "}
          <Link href="/stages/plan" className="text-foreground underline underline-offset-4">
            Gastos y plan
          </Link>{" "}
          ponés las etapas, sus fechas y sus metas.
        </p>
        {surveys((a) => `/stages?audience=${a}`)}
      </div>
    );
  }

  const wanted = Number(params.stage) - 1;
  const index = Number.isInteger(wanted) && plan.stages[wanted] ? wanted : plan.currentStage;
  const stage = plan.stages[index]!;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: AR_TZ }).format(new Date());
  const started = stage.state !== "PLANNED";
  return (
    <div className="grid gap-8">
      {!plan.stages.some((s) => measures(s, "CUSTOMERS_SURVEYED")) && (
        <p className="rounded-xl border px-4 py-3 text-sm">
          A tu plan le falta la etapa de Validación, la que mide las encuestas.{" "}
          <Link href="/stages/plan" className="underline underline-offset-4">
            Agregarla
          </Link>
        </p>
      )}
      <Stepper stages={plan.stages} current={plan.currentStage} selected={index} />
      <Summary stage={stage} />
      <Goals stage={stage} />
      <div className="grid gap-4 md:grid-cols-2">
        <Money stage={stage} />
        <Decision stage={stage} index={index} isCurrent={index === plan.currentStage} nextName={plan.stages[index + 1]?.name ?? null} today={today} />
      </div>
      {index === surveyStageIndex(plan.stages) && surveys((a) => `/stages?stage=${index + 1}&audience=${a}`)}
      {measures(stage, "MERCHANTS_READY") && (
        <Evidence title="Cómo están los comercios" note="Así están hoy.">
          <MerchantSetup merchants={merchants} />
        </Evidence>
      )}
      {measures(stage, "ORDERS_PER_DAY") && started && (
        <Evidence title="Qué pasó con los pedidos">
          <Sales stage={stage} />
        </Evidence>
      )}
    </div>
  );
}

function Evidence({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-4">
      <div>
        <h2 className="text-base font-medium">{title}</h2>
        {note && <p className="text-sm text-muted-foreground">{note}</p>}
      </div>
      {children}
    </section>
  );
}

function dates({ state, startsOn, endsOn, weeks }: Stage): string {
  if (!startsOn) return `Sin fecha, dura ${weeks} ${weeks === 1 ? "semana" : "semanas"}`;
  if (!endsOn) return `${state === "PLANNED" ? "Empieza" : "Empezó"} el ${shortDate(startsOn)}`;
  return `Del ${shortDate(startsOn)} al ${shortDate(endsOn)}`;
}

function Summary({ stage }: { stage: Stage }) {
  return (
    <div className="grid gap-1">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="text-xl font-semibold tracking-tight">{stage.name}</h2>
        <Badge variant={stage.state === "RUNNING" ? "default" : "secondary"}>{stageState(stage)}</Badge>
        <span className="text-sm text-muted-foreground">{dates(stage)}</span>
      </div>
      {stage.expected && <p className="max-w-[70ch] text-sm text-muted-foreground">Qué buscamos: {stage.expected}</p>}
    </div>
  );
}
