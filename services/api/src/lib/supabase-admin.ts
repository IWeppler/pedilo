/**
 * Llamadas de administración a Supabase Auth con la clave secreta (solo servidor). Por ahora, borrar
 * el usuario de Auth cuando el cliente elimina su cuenta.
 */
export interface SupabaseAdmin {
  url: string;
  secretKey: string;
}

/** Borra el usuario de Supabase Auth. Si ya no existe (404), cuenta como borrado. */
export async function deleteAuthUser(admin: SupabaseAdmin, userId: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const res = await fetchImpl(`${admin.url}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
    method: "DELETE",
    headers: { apikey: admin.secretKey, Authorization: `Bearer ${admin.secretKey}` },
  });
  if (!res.ok && res.status !== 404) {
    throw new Error(`Supabase Auth respondió ${res.status} al borrar el usuario`);
  }
}
