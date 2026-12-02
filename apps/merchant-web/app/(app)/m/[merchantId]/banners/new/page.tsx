import { BannerEditor } from "@/components/banner-editor";
import { PageHeader } from "@/components/page-header";

import { saveBanner } from "../actions";
import { bannerEditorData } from "../shared";

export default async function NewBannerPage({ params }: PageProps<"/m/[merchantId]/banners/new">) {
  const { merchantId } = await params;
  const { cities, specs } = await bannerEditorData(merchantId);
  return (
    <>
      <PageHeader title="Nuevo banner" description="Se guarda como borrador. Cuando esté listo, envialo a revisión desde la lista." />
      <BannerEditor action={saveBanner.bind(null, merchantId, null)} cities={cities} specs={specs} cancelHref={`/m/${merchantId}/banners`} />
    </>
  );
}
