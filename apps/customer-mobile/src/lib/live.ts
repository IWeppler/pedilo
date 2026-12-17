import { fetch as streamingFetch } from "expo/fetch";
import { useEffect, useState } from "react";
import { AppState } from "react-native";

/**
 * Canal en vivo (SSE, ADR 0059). Lee el stream con `expo/fetch`, que sí manda encabezados (el
 * EventSource del navegador no). Cada evento es un «algo cambió»: quien lo usa vuelve a pedir el
 * dato. Se corta en segundo plano y se reconecta al volver, con espera creciente si falla.
 */
/** La API manda un latido cada 25 s. Sin nada en este tiempo, la conexión está muerta aunque el teléfono no lo sepa. */
const SILENCE_MS = 70_000;

export function useLiveChannel(
  url: string | null,
  headers: () => Promise<Record<string, string>> | Record<string, string>,
  onEvent: (name: string, data: unknown) => void,
): boolean {
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!url) return;
    let stopped = false;
    /** En segundo plano: no se reconecta hasta volver. */
    let paused = false;
    let abort: AbortController | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let backoff = 3_000;

    const run = async () => {
      const controller = new AbortController();
      abort = controller;
      let silence: ReturnType<typeof setTimeout> | undefined;
      const alive = () => {
        clearTimeout(silence);
        silence = setTimeout(() => controller.abort(), SILENCE_MS);
      };
      alive();
      try {
        const res = await streamingFetch(url, { headers: { accept: "text/event-stream", ...(await headers()) }, signal: controller.signal });
        // 404/503: sin canal (o sin permiso). Se reintenta de a poco; mientras, la app consulta sola.
        if (!res.ok || !res.body) throw new Error(`live ${res.status}`);
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          alive();
          buffer += decoder.decode(value, { stream: true });
          let cut: number;
          while ((cut = buffer.indexOf("\n\n")) >= 0) {
            const block = buffer.slice(0, cut);
            buffer = buffer.slice(cut + 2);
            let name = "message";
            let data = "";
            for (const line of block.split("\n")) {
              if (line.startsWith("event:")) name = line.slice(6).trim();
              else if (line.startsWith("data:")) data += line.slice(5).trim();
            }
            if (!data) continue;
            if (name === "ready") {
              setConnected(true);
              backoff = 3_000;
              continue;
            }
            try {
              onEvent(name, JSON.parse(data));
            } catch {
              // Un evento raro no corta el canal.
            }
          }
        }
      } catch {
        // Sin señal, cortado o rechazado: se reintenta abajo.
      }
      clearTimeout(silence);
      setConnected(false);
      if (!stopped && !paused) {
        retry = setTimeout(() => void run(), backoff);
        backoff = Math.min(backoff * 2, 60_000);
      }
    };
    const stop = () => {
      clearTimeout(retry);
      abort?.abort();
      abort = null;
    };

    void run();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active" && paused) {
        paused = false;
        backoff = 3_000;
        void run();
      } else if (state !== "active" && !paused) {
        paused = true;
        stop();
      }
    });
    return () => {
      stopped = true;
      sub.remove();
      stop();
      setConnected(false);
    };
    // `headers` y `onEvent` se leen en cada conexión; cambiar de canal es cambiar la URL.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

  return connected;
}
