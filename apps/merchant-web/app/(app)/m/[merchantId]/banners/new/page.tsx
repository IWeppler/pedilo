import { Suspense } from "react";

import { BannerEditor } from "@/components/banner-editor";
import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";

import { saveBanner } from "../actions";
import { bannerEditorData } from "../shared";

type Props = PageProps<"/m/[merchantId]/banners/new">;

// Los datos van dentro de <Suspense>: con Cache Components, leerlos afuera rompe el build.
export default function NewBannerPage({ params }: Props) {
  return (
    <>
      <PageHeader title="Nuevo banner" description="Se guarda como borrador. Cuando esté listo, lo enviás a revisión desde la lista." />
      <Suspense fallback={<TableSkeleton rows={4} />}>
        <Editor params={params} />
      </Suspense>
    </>
  );
}

async function Editor({ params }: Pick<Props, "params">) {
  const { merchantId } = await params;
  const { cities, specs, merchantName } = await bannerEditorData(merchantId);
  return (
    <BannerEditor
      action={saveBanner.bind(null, merchantId, null)}
      cities={cities}
      specs={specs}
      merchantName={merchantName}
      cancelHref={`/m/${merchantId}/banners`}
    />
  );
}
