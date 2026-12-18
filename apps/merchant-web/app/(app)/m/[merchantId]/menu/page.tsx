import Link from "next/link";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { getMenuPhotoStatus, getMyMerchant, getProductTypes, merchantCall } from "@/lib/api";

import { CatalogTable } from "./catalog-table";
import { SectionsPanel } from "./sections-panel";

type Props = PageProps<"/m/[merchantId]/menu">;

export default function MenuPage({ params }: Props) {
  return (
    <Suspense fallback={<TableSkeleton rows={8} />}>
      <Menu params={params} />
    </Suspense>
  );
}

async function Menu({ params }: { params: Props["params"] }) {
  const { merchantId } = await params;
  const [merchant, menu, productTypes, photoStatus] = await Promise.all([
    getMyMerchant(merchantId),
    merchantCall((api) =>
      api.GET("/v1/merchants/{merchantId}/menu", {
        params: { path: { merchantId } },
      }),
    ),
    getProductTypes(),
    getMenuPhotoStatus(merchantId),
  ]);
  const base = `/m/${merchantId}/menu`;
  const suspended = merchant.status === "SUSPENDED";
  const countBySection = new Map<string, number>();
  for (const p of menu.products) {
    if (p.active && p.sectionId) countBySection.set(p.sectionId, (countBySection.get(p.sectionId) ?? 0) + 1);
  }

  return (
    <>
      <PageHeader
        title="Catálogo"
        description={merchant.displayName}
        actions={
          !suspended && (
            <>
              {photoStatus?.available && (
                <Link href={`${base}/photo-import`} className={buttonVariants({ variant: "outline" })}>
                  Cargar desde la carta
                </Link>
              )}
              <Link href={`${base}/import`} className={buttonVariants({ variant: "outline" })}>
                Importar planilla
              </Link>
              <Link href={`${base}/products/new`} className={buttonVariants()}>
                Nuevo producto
              </Link>
            </>
          )
        }
      />

      {suspended ? (
        <Alert variant="destructive">
          <AlertDescription>
            Tu comercio está suspendido: el catálogo no se puede modificar.
          </AlertDescription>
        </Alert>
      ) : (
        merchant.status !== "APPROVED" && (
          <Alert>
            <AlertDescription>
              Podés ir armando el catálogo. Los clientes lo van a ver cuando tu
              comercio esté aprobado.
            </AlertDescription>
          </Alert>
        )
      )}

      <CatalogTable
        merchantId={merchantId}
        sections={menu.sections}
        products={menu.products}
        productTypes={productTypes}
        editable={!suspended}
        sectionsButton={
          !suspended && (
            <SectionsPanel
              merchantId={merchantId}
              sections={menu.sections}
              counts={Object.fromEntries(countBySection)}
            />
          )
        }
      />
    </>
  );
}
