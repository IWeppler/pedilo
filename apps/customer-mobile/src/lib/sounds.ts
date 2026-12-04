import { createAudioPlayer, setAudioModeAsync } from "expo-audio";
import * as Haptics from "expo-haptics";
import { useSyncExternalStore } from "react";

import { kv } from "@/lib/storage";

/**
 * Sonidos y vibración de la app. Se pueden apagar desde «Cuenta». Prendidos por defecto.
 * Respetan el modo silencio del teléfono: en silencio solo vibra.
 */
const KEY = "pedilo:sounds";

let enabled = true;
const listeners = new Set<() => void>();

// Se lee una vez al abrir la app; hasta entonces vale el default (prendido).
void kv.get(KEY).then((value) => {
  if (value === "off") {
    enabled = false;
    listeners.forEach((l) => l());
  }
});

export function setSoundsEnabled(next: boolean) {
  enabled = next;
  listeners.forEach((l) => l());
  void kv.set(KEY, next ? "on" : "off");
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

export function useSoundsEnabled(): boolean {
  return useSyncExternalStore(subscribe, () => enabled, () => true);
}

let audioModeSet = false;

/** «¡Pedido confirmado!»: dos notas ascendentes (~700 ms) y una vibración de éxito. */
export function playOrderConfirmed() {
  if (!enabled) return;
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  try {
    if (!audioModeSet) {
      audioModeSet = true;
      // Sin sonar en modo silencio y sin cortar la música que esté escuchando: se mezcla.
      void setAudioModeAsync({ playsInSilentMode: false, interruptionMode: "mixWithOthers" }).catch(() => {});
    }
    const player = createAudioPlayer(require("../../assets/sounds/order-confirmed.wav"));
    player.play();
    setTimeout(() => player.remove(), 2_000);
  } catch {
    // Sin audio (web sin interacción, módulo ausente): la pantalla de confirmación alcanza.
  }
}
