import { notFound } from "next/navigation";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { adminCall } from "@/lib/api";

import { savePlatformPromotion } from "../actions";
import { scopeOptions } from "../options";
import { PlatformPromotionForm } from "../promotion-form";

type Params = { params: Promise<{ id: string }> };

// Los datos van dentro de <Suspense>: con Cache Components, leerlos afuera rompe el build.
export default function EditPlatformPromotionPage({ params }: Params) {
  return (
    <Suspense fallback={<TableSkeleton rows={4} />}>
      <Editor params={params} />
    </Suspense>
  );
}

async function Editor({ params }: Params) {
  const { id } = await params;
  const [promotions, { cities, merchants }] = await Promise.all([adminCall((api) => api.GET("/v1/admin/platform-promotions")), scopeOptions()]);
  const promotion = promotions.find((p) => p.id === id);
  if (!promotion) notFound();
  return (
    <>
      <PageHeader title="Editar promo de Pedilo" description={`${promotion.redemptionsCount} usos hasta ahora.`} />
      <PlatformPromotionForm action={savePlatformPromotion.bind(null, promotion.id)} promotion={promotion} cities={cities} merchants={merchants} />
    </>
  );
}
