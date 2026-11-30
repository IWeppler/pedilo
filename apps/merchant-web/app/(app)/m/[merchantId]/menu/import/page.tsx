import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { getMyMerchant } from "@/lib/api";

import { ImportWizard } from "./import-wizard";

type Props = PageProps<"/m/[merchantId]/menu/import">;

export default function ImportPage({ params }: Props) {
  return (
    <>
      <PageHeader title="Importar planilla" description="Cargá o actualizá muchos productos de una vez." />
      <Suspense fallback={<TableSkeleton rows={4} />}>
        <Import params={params} />
      </Suspense>
    </>
  );
}

async function Import({ params }: { params: Props["params"] }) {
  const { merchantId } = await params;
  const merchant = await getMyMerchant(merchantId);
  if (merchant.status === "SUSPENDED") {
    return (
      <Alert variant="destructive">
        <AlertDescription>Tu comercio está suspendido: el catálogo no se puede modificar.</AlertDescription>
      </Alert>
    );
  }
  return <ImportWizard merchantId={merchantId} />;
}
