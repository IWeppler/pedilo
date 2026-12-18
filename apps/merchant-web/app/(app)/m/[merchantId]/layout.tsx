import { BadgeCheck } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

import { BillingNotice } from "@/components/billing-notice";
import { MerchantNav, type NavKey } from "@/components/merchant-nav";
import { MerchantStatusBadge } from "@/components/merchant-status-badge";
import { NAVBAR_TITLE_ID } from "@/components/page-header";
import { SidebarFrame, SidebarProvider, SidebarToggle } from "@/components/sidebar";
import { StrikesNotice } from "@/components/strikes-notice";
import { Skeleton } from "@/components/ui/skeleton";
import { UserMenu } from "@/components/user-menu";
import { getCurrentUser, getMyMerchant } from "@/lib/api";
import { getLaunchSteps, serverPending } from "@/lib/launch";

import { logout } from "../../../login/actions";
import { AvailabilityControl } from "./availability";
import { LaunchNavCount } from "./launch";
import { AlertBanner, AlertsToggle, ConnectionNotice, NotificationBell, OrderAlertsProvider } from "./order-alerts";

type Params = LayoutProps<"/m/[merchantId]">["params"];

/**
 * Panel de un comercio: sidebar con las secciones (Pedidos primero, colapsable a íconos) y la
 * cuenta al pie; a la derecha, el navbar con el título de la página (lo pone `PageHeader`) y la
 * campana de avisos. En celular el sidebar es un cajón.
 * El aviso de pedidos nuevos queda visible en todas las páginas (SPEC §10).
 */
export default function MerchantLayout({ children, params }: LayoutProps<"/m/[merchantId]">) {
  return (
    <OrderAlertsProvider>
      <SidebarProvider>
        <div className="flex min-h-svh flex-1">
          <SidebarFrame>
            <Suspense fallback={<SidebarSkeleton />}>
              <Sidebar params={params} />
            </Suspense>
          </SidebarFrame>

          <div className="flex min-w-0 flex-1 flex-col">
            <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-background/95 px-3 backdrop-blur md:px-4">
              <SidebarToggle />
              <div id={NAVBAR_TITLE_ID} className="min-w-0 flex-1" />
              <Suspense fallback={null}>
                <Availability params={params} />
              </Suspense>
              <AlertsToggle />
              <NotificationBell />
            </header>
            <main data-panel="true" className="group/panel mx-auto grid w-full max-w-[90rem] content-start gap-6 px-4 py-6 has-[[data-wide]]:max-w-[120rem] md:px-8 has-[[data-wide]]:md:px-5">
              <ConnectionNotice />
              <AlertBanner />
              <Suspense fallback={null}>
                <Strikes params={params} />
              </Suspense>
              <Suspense fallback={null}>
                <Billing params={params} />
              </Suspense>
              {children}
            </main>
          </div>
        </div>
      </SidebarProvider>
    </OrderAlertsProvider>
  );
}

/** Abierto, con demora o pausado: solo con el comercio aprobado (ADR 0056). */
async function Availability({ params }: { params: Params }) {
  const { merchantId } = await params;
  const merchant = await getMyMerchant(merchantId);
  if (merchant.status !== "APPROVED") return null;
  return <AvailabilityControl merchantId={merchant.id} availability={merchant.availability} />;
}

async function Strikes({ params }: { params: Params }) {
  const { merchantId } = await params;
  return <StrikesNotice merchantId={merchantId} />;
}

async function Billing({ params }: { params: Params }) {
  const { merchantId } = await params;
  return <BillingNotice merchantId={merchantId} />;
}

async function Sidebar({ params }: { params: Params }) {
  const { merchantId } = await params;
  const [merchant, me] = await Promise.all([getMyMerchant(merchantId), getCurrentUser()]);
  const approved = merchant.status === "APPROVED";
  // Pasos que faltan para ponerse en marcha (ADR 0101). Si algo falla, el menú sale igual, sin contador.
  const launch = approved ? await getLaunchSteps(merchant).catch(() => null) : null;
  const enabled: NavKey[] = [
    ...(approved ? (["orders"] as const) : []),
    "menu",
    "promotions",
    ...(approved ? (["banners"] as const) : []),
    ...(approved ? (["couriers", "reports", "ratings"] as const) : []),
    ...(merchant.status !== "DRAFT" ? (["claims"] as const) : []),
    "store",
  ];

  return (
    <>
      <div className="flex h-14 items-center gap-3 border-b px-4 md:group-data-[collapsed=true]/sidebar:justify-center md:group-data-[collapsed=true]/sidebar:px-0">
        <Link
          href="/"
          title="Voyya Comercios"
          className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-foreground text-sm font-bold text-background"
        >
          {merchant.displayName.charAt(0).toUpperCase()}
        </Link>
        <div className="grid min-w-0 justify-items-start md:group-data-[collapsed=true]/sidebar:hidden">
          <span className="flex min-w-0 max-w-full items-center gap-1 text-sm font-semibold">
            <span className="truncate">{merchant.displayName}</span>
            {approved && (
              <BadgeCheck className="size-4 shrink-0 fill-[#0095f6] text-white" aria-label="Comercio aprobado" role="img" />
            )}
          </span>
          {approved ? (
            <span className="text-xs text-muted-foreground">Voyya Comercios</span>
          ) : (
            <MerchantStatusBadge status={merchant.status} />
          )}
        </div>
      </div>
      <div className="flex-1 overflow-y-auto px-3 py-3 md:group-data-[collapsed=true]/sidebar:px-2">
        <MerchantNav
          merchantId={merchant.id}
          enabled={enabled}
          badges={launch ? { store: <LaunchNavCount serverPending={serverPending(launch)} /> } : undefined}
        />
      </div>
      <div className="border-t p-2">
        <UserMenu userId={me.id} email={me.email} phone={me.phone} logout={logout} />
      </div>
    </>
  );
}

function SidebarSkeleton() {
  return (
    <div className="grid gap-3 p-4">
      <Skeleton className="h-8 w-full" />
      <Skeleton className="mt-2 h-8 w-full" />
      <Skeleton className="h-8 w-full" />
      <Skeleton className="h-8 w-full" />
    </div>
  );
}
