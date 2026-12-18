import { adminCall } from "@/lib/api";

/** Ciudades, comercios aprobados y tipos de comida para armar una campaña. */
export async function campaignOptions() {
  const [cities, merchants, foodTypes] = await Promise.all([
    adminCall((api) => api.GET("/v1/admin/cities")),
    adminCall((api) => api.GET("/v1/admin/merchants")),
    adminCall((api) => api.GET("/v1/admin/categories", { params: { query: { kind: "PRODUCT" } } })),
  ]);
  return {
    cities: cities.map((c) => ({ id: c.id, name: c.name })),
    merchants: merchants.filter((m) => m.status === "APPROVED").map((m) => ({ id: m.id, name: m.displayName })),
    foodTypes: foodTypes.map((c) => ({ id: c.id, name: c.name, slug: c.slug })),
  };
}

export type CampaignOptions = Awaited<ReturnType<typeof campaignOptions>>;
