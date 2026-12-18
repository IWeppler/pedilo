import { notFound } from "next/navigation";
import { Suspense } from "react";

import { BannerEditor } from "@/components/banner-editor";
import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { merchantCall } from "@/lib/api";

import { saveBanner } from "../actions";
import { bannerEditorData } from "../shared";

type Props = PageProps<"/m/[merchantId]/banners/[bannerId]">;

// Los datos van dentro de <Suspense>: con Cache Components, leerlos afuera rompe el build.
export default function EditBannerPage({ params }: Props) {
  return (
    <>
      <PageHeader title="Editar banner" description="Si no elegís otra imagen, queda la que ya subiste." />
      <Suspense fallback={<TableSkeleton rows={4} />}>
        <Editor params={params} />
      </Suspense>
    </>
  );
}

async function Editor({ params }: Pick<Props, "params">) {
  const { merchantId, bannerId } = await params;
  const [banners, { cities, specs, merchantName }] = await Promise.all([
    merchantCall((api) => api.GET("/v1/merchants/{merchantId}/banners", { params: { path: { merchantId } } }), { notFoundOn404: true }),
    bannerEditorData(merchantId),
  ]);
  const banner = banners.find((b) => b.id === bannerId);
  if (!banner || (banner.status !== "DRAFT" && banner.status !== "REJECTED")) notFound();
  return (
    <BannerEditor
      action={saveBanner.bind(null, merchantId, banner.id)}
      banner={banner}
      cities={cities}
      specs={specs}
      merchantName={merchantName}
      cancelHref={`/m/${merchantId}/banners`}
    />
  );
}
