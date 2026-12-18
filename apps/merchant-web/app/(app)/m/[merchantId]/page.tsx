import type { MerchantDetail } from "@pedilo/api-client";
import { formatCuit } from "@pedilo/domain";
import { formatDateTime } from "@pedilo/web-utils";
import { ExternalLink } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

import { MerchantStatusBadge } from "@/components/merchant-status-badge";
import { OnboardingSteps } from "@/components/onboarding-steps";
import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getMyMerchant, getReferenceData } from "@/lib/api";
import { getLaunchSteps, type LaunchSteps, serverPending } from "@/lib/launch";
import { mainLocation } from "@/lib/location";

import { connectMercadoPago, setDeliveryCouriers } from "./actions";
import { LaunchGuide } from "./launch";
import { AlertPreferences } from "./order-alerts";
import { PrintSettingsForm } from "./orders/print";
import { SubmitForReview } from "./submit-button";

type Params = PageProps<"/m/[merchantId]">["params"];

export default function MerchantHomePage({ params }: PageProps<"/m/[merchantId]">) {
  return (
    <Suspense fallback={<TableSkeleton rows={6} />}>
      <MerchantHome params={params} />
    </Suspense>
  );
}

async function MerchantHome({ params }: { params: Params }) {
  const { merchantId } = await params;
  const [merchant, { rubros, cities }] = await Promise.all([getMyMerchant(merchantId), getReferenceData()]);
  // «Poné tu comercio en marcha» (ADR 0101): con el comercio aprobado.
  const launch = merchant.status === "APPROVED" ? await getLaunchSteps(merchant) : null;
  const rubro = rubros.find((r) => r.id === merchant.categoryId);
  const cityName = new Map(cities.map((c) => [c.id, c.name]));
  const editable = merchant.status !== "PENDING_REVIEW" && merchant.status !== "SUSPENDED";
  const canSubmit = merchant.status === "DRAFT" || merchant.status === "REJECTED";
  const base = `/m/${merchant.id}`;

  return (
    <>
      {/* Las secciones (pedidos, catálogo, repartidores…) están en el sidebar del layout. */}
      <PageHeader
        title="Mi comercio"
        description={<MerchantStatusBadge status={merchant.status} />}
        actions={merchant.status === "APPROVED" ? (
          <Link href={`/comercio/${merchant.slug}`} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "outline" })}>
            Ver página pública <ExternalLink aria-hidden="true" />
          </Link>
        ) : undefined}
      />

      <StatusMessage merchant={merchant} launch={launch} />

      {launch && (
        <LaunchGuide
          merchantId={merchant.id}
          merchantName={merchant.displayName}
          cityName={cityName.get(mainLocation(merchant)?.cityId ?? "") ?? null}
          publicHref={`/comercio/${merchant.slug}`}
          steps={launch}
          connectMercadoPago={connectMercadoPago.bind(null, merchant.id)}
          setDeliveryCouriers={setDeliveryCouriers.bind(null, merchant.id)}
        />
      )}

      {canSubmit && (
        <Card>
          <CardHeader>
            <CardTitle>Para enviar a revisión</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4">
            <OnboardingSteps merchant={merchant} />
            {merchant.onboarding.ready ? (
              <SubmitForReview merchantId={merchant.id} resubmit={merchant.status === "REJECTED"} />
            ) : (
              <p className="text-sm text-muted-foreground">Completá lo que falta y vas a poder enviarlo.</p>
            )}
          </CardContent>
        </Card>
      )}

      {merchant.status === "APPROVED" && (
        <Card id="avisos" className="scroll-mt-20">
          <CardHeader>
            <CardTitle>Avisos</CardTitle>
            <CardDescription>Cómo te enterás de los pedidos y las novedades. Vale para este navegador: cada dispositivo se configura aparte.</CardDescription>
          </CardHeader>
          <CardContent>
            <AlertPreferences />
          </CardContent>
        </Card>
      )}

      {merchant.status === "APPROVED" && (
        <Card id="impresora" className="scroll-mt-20">
          <CardHeader>
            <CardTitle>Impresora</CardTitle>
            <CardDescription>
              Para la comanda y el ticket. Vale para esta computadora: se configura en la que tiene la térmica enchufada.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <PrintSettingsForm />
          </CardContent>
        </Card>
      )}

      {merchant.status === "APPROVED" && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3">
            <div className="grid gap-1">
              <CardTitle>Suscripción y liquidaciones</CardTitle>
              <CardDescription>Lo pendiente de pago, las liquidaciones y los movimientos.</CardDescription>
            </div>
            <Link href={`${base}/billing`} className={buttonVariants({ variant: "outline", size: "sm" })}>
              Ver cuenta
            </Link>
          </CardHeader>
        </Card>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3">
          <CardTitle>Datos del comercio</CardTitle>
          {editable && (
            <Link href={`${base}/profile`} className={buttonVariants({ variant: "outline", size: "sm" })}>
              Editar
            </Link>
          )}
        </CardHeader>
        <CardContent>
          <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
            <Item label="Rubro">{rubro?.name ?? "—"}</Item>
            <Item label="Razón social">{merchant.legalName}</Item>
            <Item label="CUIT">
              <span className="font-mono">{formatCuit(merchant.taxId)}</span>
            </Item>
            <Item label="Contacto">
              {merchant.contactPhone}
              {merchant.contactEmail && <span className="block">{merchant.contactEmail}</span>}
            </Item>
          </dl>
        </CardContent>
      </Card>

      <LocationSummary merchant={merchant} cityName={cityName} editable={editable} />
    </>
  );
}

function StatusMessage({ merchant, launch }: { merchant: MerchantDetail; launch: LaunchSteps | null }) {
  switch (merchant.status) {
    case "DRAFT":
      return null;
    case "PENDING_REVIEW":
      return (
        <Alert>
          <AlertTitle>Estamos revisando tu comercio</AlertTitle>
          <AlertDescription>
            Lo enviaste el {formatDateTime(merchant.submittedAt)}; mientras dure la revisión no se pueden hacer cambios.
          </AlertDescription>
        </Alert>
      );
    case "REJECTED":
      return (
        <Alert variant="destructive">
          <AlertTitle>Necesitamos que corrijas algo</AlertTitle>
          <AlertDescription>
            {merchant.rejectionReason ?? "Revisá tus datos."} Cuando lo corrijas, volvé a enviarlo a revisión.
          </AlertDescription>
        </Alert>
      );
    case "APPROVED":
      // Mientras falten pasos, la guía dice qué hacer (Mercado Pago incluido, si es obligatorio).
      if (launch && serverPending(launch) > 0) return null;
      // Sin Mercado Pago, cuando la plataforma lo exige, no aparece en la app (ADR 0071).
      if (launch?.payments.required && launch.payments.state !== "connected") {
        return (
          <Alert variant="destructive">
            <AlertTitle>Conectá Mercado Pago para aparecer en la app</AlertTitle>
            <AlertDescription>
              Tu comercio está aprobado, pero los clientes todavía no lo ven: para estar en la app hace falta que puedan pagarte con
              tarjeta. Conectá tu cuenta en <Link href={`/m/${merchant.id}/profile`} className="font-medium underline">Perfil</Link>; vas a
              seguir pudiendo cobrar en efectivo o por transferencia.
            </AlertDescription>
          </Alert>
        );
      }
      return (
        <Alert>
          <AlertTitle>Tu comercio está aprobado</AlertTitle>
          <AlertDescription>
            Ya aparece en la app. Podés seguir ajustando el catálogo, el local, los horarios y las zonas.
          </AlertDescription>
        </Alert>
      );
    case "SUSPENDED":
      return (
        <Alert variant="destructive">
          <AlertTitle>Tu comercio está suspendido</AlertTitle>
          <AlertDescription>
            {merchant.rejectionReason ? `Motivo: ${merchant.rejectionReason}. ` : ""}No aparece en la app ni recibe pedidos nuevos;
            podés terminar los que tenías en curso. Contactá al equipo de Voyya.
          </AlertDescription>
        </Alert>
      );
  }
}

/** Resumen del local (dirección, entregas, horario) con el acceso a «Local y entregas». */
function LocationSummary({
  merchant,
  cityName,
  editable,
}: {
  merchant: MerchantDetail;
  cityName: Map<string, string>;
  editable: boolean;
}) {
  const branch = mainLocation(merchant);
  const href = `/m/${merchant.id}/local`;

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3">
        <div className="grid gap-1">
          <CardTitle>Local y entregas</CardTitle>
          <CardDescription>Dirección, formas de entrega, horario y zonas de envío.</CardDescription>
        </div>
        <Link href={href} className={buttonVariants({ variant: branch ? "outline" : "default", size: "sm" })}>
          {!editable ? "Ver" : branch ? "Editar" : "Cargar"}
        </Link>
      </CardHeader>
      <CardContent className="grid gap-1 text-sm">
        {!branch ? (
          <p className="text-muted-foreground">Todavía no cargaste la dirección del local.</p>
        ) : (
          <>
            <span>
              {branch.addressLine}, {cityName.get(branch.cityId) ?? ""}
              {!branch.active && <span className="text-muted-foreground"> · no está recibiendo pedidos</span>}
            </span>
            <span className="text-muted-foreground">
              {[branch.acceptsPickup && "Retiro en el local", branch.acceptsDelivery && `Envío (${branch.zones.filter((z) => z.active).length} zonas)`]
                .filter(Boolean)
                .join(" · ") || "Sin formas de entrega"}
              {" · "}
              {branch.hours.length ? "Horario cargado" : "Sin horario"}
            </span>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
