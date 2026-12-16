"use server";

import type { InterestStage } from "@pedilo/domain";
import { revalidatePath } from "next/cache";

import { adminCall } from "@/lib/api";

export async function deleteSignup(id: string): Promise<{ error: string | null }> {
  try {
    await adminCall((api) => api.DELETE("/v1/admin/interest/{id}", { params: { path: { id } } }));
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No pudimos eliminar los datos." };
  }
  revalidatePath("/interest");
  return { error: null };
}

export async function setStage(id: string, stage: InterestStage): Promise<{ error: string | null }> {
  try {
    await adminCall((api) => api.PATCH("/v1/admin/interest/{id}", { params: { path: { id } }, body: { stage } }));
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No pudimos cambiar la etapa." };
  }
  revalidatePath("/interest");
  return { error: null };
}
