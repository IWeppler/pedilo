import { adminCall } from "@/lib/api";

/** Ciudades y comercios aprobados para elegir el alcance de una promo de Pedilo. */
export async function scopeOptions() {
  const [cities, merchants] = await Promise.all([
    adminCall((api) => api.GET("/v1/admin/cities")),
    adminCall((api) => api.GET("/v1/admin/merchants")),
  ]);
  return {
    cities: cities.map((c) => ({ id: c.id, name: `${c.name} (${c.province})` })),
    merchants: merchants.filter((m) => m.status === "APPROVED").map((m) => ({ id: m.id, name: m.displayName })),
  };
}
