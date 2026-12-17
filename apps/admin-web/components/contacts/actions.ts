"use server";

import { revalidatePath } from "next/cache";

import { adminCall } from "@/lib/api";

export async function deleteContact(id: string): Promise<{ error: string | null }> {
  try {
    await adminCall((api) => api.DELETE("/v1/admin/interest/{id}", { params: { path: { id } } }));
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No pudimos eliminar los datos." };
  }
  revalidatePath("/customers");
  revalidatePath("/merchants", "layout");
  return { error: null };
}
