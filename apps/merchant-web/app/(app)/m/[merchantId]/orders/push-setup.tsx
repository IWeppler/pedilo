"use client";

import type { MerchantAlertTopic } from "@pedilo/domain";
import { useCallback, useEffect, useState, useTransition } from "react";

import { getPushPreferences, getPushPublicKey, removePushSubscription, savePushPreferences, savePushSubscription, sendTestPush } from "../push-actions";

/**
 * Notificaciones del dispositivo (Web Push, ADR 0009): llegan aunque el panel esté cerrado. Cada
 * navegador o dispositivo se activa por separado y elige qué temas recibe (ADR 0070). En iPhone
 * solo funciona si el panel se agrega a la pantalla de inicio.
 */
export type PushState = "loading" | "unsupported" | "unconfigured" | "denied" | "off" | "on";

/** Copia local de los temas apagados: la alarma de la pestaña también la respeta. */
export const MUTED_KEY = "pedilo.alerts.muted";

export function usePushDevice(merchantId: string) {
  const [state, setState] = useState<PushState>("loading");
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [muted, setMuted] = useState<MerchantAlertTopic[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    if (!merchantId) return;
    let cancelled = false;
    void (async () => {
      const next = await detect();
      if (cancelled) return;
      setPublicKey(next.publicKey);
      setEndpoint(next.endpoint);
      setState(next.state);
      if (next.state === "on" && next.endpoint) {
        const prefs = await getPushPreferences(merchantId, next.endpoint);
        if (!cancelled && prefs) {
          setMuted(prefs.mutedTopics);
          rememberMuted(prefs.mutedTopics);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [merchantId]);

  const enable = useCallback(
    () =>
      start(async () => {
        setMessage(null);
        if (!publicKey) return;
        const permission = await Notification.requestPermission();
        if (permission !== "granted") {
          setState(permission === "denied" ? "denied" : "off");
          return;
        }
        try {
          const registration = await navigator.serviceWorker.register("/sw.js");
          await navigator.serviceWorker.ready;
          const subscription =
            (await registration.pushManager.getSubscription()) ??
            (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(publicKey) }));
          const json = subscription.toJSON();
          const { ok } = await savePushSubscription(merchantId, {
            endpoint: subscription.endpoint,
            keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" },
          });
          if (!ok) throw new Error("save");
          setEndpoint(subscription.endpoint);
          const prefs = await getPushPreferences(merchantId, subscription.endpoint);
          setMuted(prefs?.mutedTopics ?? []);
          rememberMuted(prefs?.mutedTopics ?? []);
          setState("on");
        } catch {
          setMessage("No pudimos activar las notificaciones en este navegador. Probá de nuevo.");
        }
      }),
    [merchantId, publicKey],
  );

  const disable = useCallback(
    () =>
      start(async () => {
        setMessage(null);
        const subscription = await (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription();
        if (subscription) {
          await removePushSubscription(merchantId, subscription.endpoint);
          await subscription.unsubscribe();
        }
        setEndpoint(null);
        setState("off");
      }),
    [merchantId],
  );

  const test = useCallback(
    () =>
      start(async () => {
        const { ok } = await sendTestPush(merchantId);
        setMessage(ok ? "Te mandamos una notificación de prueba: llega en unos segundos." : "No pudimos mandar la prueba.");
      }),
    [merchantId],
  );

  /** Prende o apaga un tema; si falla al guardar, vuelve atrás. */
  const toggleTopic = useCallback(
    (topic: MerchantAlertTopic, on: boolean) => {
      if (!endpoint) return;
      const before = muted;
      const next = on ? muted.filter((t) => t !== topic) : [...muted, topic];
      setMuted(next);
      rememberMuted(next);
      start(async () => {
        const { ok } = await savePushPreferences(merchantId, endpoint, next);
        if (!ok) {
          setMuted(before);
          rememberMuted(before);
          setMessage("No pudimos guardar el cambio. Probá de nuevo.");
        }
      });
    },
    [endpoint, merchantId, muted],
  );

  return { state, muted, message, pending, enable, disable, test, toggleTopic };
}

function rememberMuted(topics: MerchantAlertTopic[]) {
  localStorage.setItem(MUTED_KEY, JSON.stringify(topics));
}

async function detect(): Promise<{ state: PushState; publicKey: string | null; endpoint: string | null }> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    return { state: "unsupported", publicKey: null, endpoint: null };
  }
  const publicKey = await getPushPublicKey().catch(() => null);
  if (!publicKey) return { state: "unconfigured", publicKey: null, endpoint: null };
  if (Notification.permission === "denied") return { state: "denied", publicKey, endpoint: null };
  const registration = await navigator.serviceWorker.getRegistration("/");
  const subscription = await registration?.pushManager.getSubscription();
  const on = Boolean(subscription) && Notification.permission === "granted";
  return { state: on ? "on" : "off", publicKey, endpoint: on ? subscription!.endpoint : null };
}

/** Clave VAPID (base64url) → bytes, como pide `pushManager.subscribe`. */
function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const padded = (value + "=".repeat((4 - (value.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}
