"use server";

import { revalidatePath } from "next/cache";

import { adminCall } from "@/lib/api";

export async function moderateComment(id: string, type: "MERCHANT" | "DELIVERY", visible: boolean, reason: string) {
  const trimmedReason = reason.trim();
  if (!visible && (trimmedReason.length < 10 || trimmedReason.length > 500)) return { error: "Escribí un motivo de entre 10 y 500 caracteres." };
  try {
    await adminCall((api) => api.PATCH("/v1/admin/rating-comments/{type}/{ratingId}", {
      params: { path: { type, ratingId: id } },
      body: { visible, reason: visible ? null : trimmedReason },
    }));
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No pudimos guardar la moderación." };
  }
  revalidatePath("/rating-comments");
  return { error: null };
}
