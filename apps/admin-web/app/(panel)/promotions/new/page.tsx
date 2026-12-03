import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";

import { savePlatformPromotion } from "../actions";
import { scopeOptions } from "../options";
import { PlatformPromotionForm } from "../promotion-form";

// Los datos van dentro de <Suspense>: con Cache Components, leerlos afuera rompe el build.
export default function NewPlatformPromotionPage() {
  return (
    <>
      <PageHeader title="Nueva promo de Pedilo" />
      <Suspense fallback={<TableSkeleton rows={4} />}>
        <Form />
      </Suspense>
    </>
  );
}

async function Form() {
  const { cities, merchants } = await scopeOptions();
  return <PlatformPromotionForm action={savePlatformPromotion.bind(null, null)} cities={cities} merchants={merchants} />;
}
