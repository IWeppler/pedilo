import Link from "next/link";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { getMenuPhotoStatus, getMyMerchant } from "@/lib/api";

import { PhotoImport } from "./photo-import";

type Props = PageProps<"/m/[merchantId]/menu/photo-import">;

// Leer una carta larga puede tardar más de un minuto (vale para las Server Actions de la página).
export const maxDuration = 120;

export default function PhotoImportPage({ params }: Props) {
  return (
    <>
      <PageHeader title="Cargar desde la carta" description="Sacale fotos a tu carta y armamos los productos para que los revises." />
      <Suspense fallback={<TableSkeleton rows={4} />}>
        <Content params={params} />
      </Suspense>
    </>
  );
}

async function Content({ params }: { params: Props["params"] }) {
  const { merchantId } = await params;
  const [merchant, status] = await Promise.all([getMyMerchant(merchantId), getMenuPhotoStatus(merchantId)]);
  if (merchant.status === "SUSPENDED") {
    return (
      <Alert variant="destructive">
        <AlertDescription>Tu comercio está suspendido: el catálogo no se puede modificar.</AlertDescription>
      </Alert>
    );
  }
  if (!status?.available) {
    return (
      <Alert>
        <AlertDescription>
          La lectura de cartas no está disponible por ahora. Podés{" "}
          <Link href={`/m/${merchantId}/menu/import`} className="underline underline-offset-4">
            importar una planilla
          </Link>{" "}
          o cargar los productos a mano.
        </AlertDescription>
      </Alert>
    );
  }
  return <PhotoImport merchantId={merchantId} status={status} />;
}
