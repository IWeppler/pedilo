import { getMyMerchant, getReferenceData, merchantCall } from "@/lib/api";

/** Ciudades donde el comercio tiene sucursal y las reglas y tarifa de los banners (ADR 0048). */
export async function bannerEditorData(merchantId: string) {
  const [merchant, { cities }, specs] = await Promise.all([
    getMyMerchant(merchantId),
    getReferenceData(),
    merchantCall((api) => api.GET("/v1/merchants/{merchantId}/banners/specs", { params: { path: { merchantId } } })),
  ]);
  const mine = new Set(merchant.branches.map((b) => b.cityId));
  return { cities: cities.filter((c) => mine.has(c.id)).map((c) => ({ id: c.id, name: c.name })), specs, merchantName: merchant.displayName };
}
