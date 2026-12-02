import { notFound } from "next/navigation";

import { PageHeader } from "@/components/page-header";
import { adminCall } from "@/lib/api";

import { savePlatformPromotion } from "../actions";
import { scopeOptions } from "../options";
import { PlatformPromotionForm } from "../promotion-form";

export default async function EditPlatformPromotionPage({ params }: { params: Promise<{ id: string }> }) {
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
