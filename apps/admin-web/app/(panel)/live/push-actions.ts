"use server";

import { adminCall } from "@/lib/api";

/** Alertas del admin por Web Push (ADR 0060). Los permisos los aplica la API. */

export async function getPushPublicKey(): Promise<string | null> {
  const { publicKey } = await adminCall((api) => api.GET("/v1/push/public-key"));
  return publicKey;
}

export async function savePushSubscription(subscription: { endpoint: string; keys: { p256dh: string; auth: string } }): Promise<{ ok: boolean }> {
  try {
    await adminCall((api) => api.POST("/v1/admin/push-subscriptions", { body: subscription }));
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

export async function removePushSubscription(endpoint: string): Promise<{ ok: boolean }> {
  try {
    await adminCall((api) => api.POST("/v1/admin/push-subscriptions/remove", { body: { endpoint } }));
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

export async function sendTestPush(): Promise<{ ok: boolean }> {
  try {
    await adminCall((api) => api.POST("/v1/admin/push-subscriptions/test"));
    return { ok: true };
  } catch {
    return { ok: false };
  }
}
