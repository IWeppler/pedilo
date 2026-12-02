import { notFound } from "next/navigation";

import { BannerEditor } from "@/components/banner-editor";
import { PageHeader } from "@/components/page-header";
import { merchantCall } from "@/lib/api";

import { saveBanner } from "../actions";
import { bannerEditorData } from "../shared";

export default async function EditBannerPage({ params }: PageProps<"/m/[merchantId]/banners/[bannerId]">) {
  const { merchantId, bannerId } = await params;
  const [banners, { cities, specs }] = await Promise.all([
    merchantCall((api) => api.GET("/v1/merchants/{merchantId}/banners", { params: { path: { merchantId } } }), { notFoundOn404: true }),
    bannerEditorData(merchantId),
  ]);
  const banner = banners.find((b) => b.id === bannerId);
  if (!banner || (banner.status !== "DRAFT" && banner.status !== "REJECTED")) notFound();
  return (
    <>
      <PageHeader title="Editar banner" description="Si no elegís otra imagen, queda la que ya subiste." />
      <BannerEditor
        action={saveBanner.bind(null, merchantId, banner.id)}
        banner={banner}
        cities={cities}
        specs={specs}
        cancelHref={`/m/${merchantId}/banners`}
      />
    </>
  );
}
