import { PageHeader } from "@/components/page-header";

import { savePlatformPromotion } from "../actions";
import { scopeOptions } from "../options";
import { PlatformPromotionForm } from "../promotion-form";

export default async function NewPlatformPromotionPage() {
  const { cities, merchants } = await scopeOptions();
  return (
    <>
      <PageHeader title="Nueva promo de Pedilo" />
      <PlatformPromotionForm action={savePlatformPromotion.bind(null, null)} cities={cities} merchants={merchants} />
    </>
  );
}
