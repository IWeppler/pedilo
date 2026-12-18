"use client";

import { Dialog } from "@base-ui/react/dialog";
import { Popover } from "@base-ui/react/popover";
import { MERCHANT_ALERT_TOPICS } from "@pedilo/domain";
import { createRefreshGate, type FormState, initialFormState, withConnection } from "@pedilo/web-utils";
import { Bell, BellRing, CloudOff, Volume2, VolumeX } from "lucide-react";
import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  createContext,
  type ReactNode,
  Suspense,
  useActionState,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
} from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { LIVE_CHAT_EVENT } from "./live";
import { liveUrl } from "./live-actions";
import { acknowledgeOrders } from "./orders/actions";
import { MUTED_KEY, usePushDevice } from "./orders/push-setup";

/**
 * Avisos de pedidos nuevos (SPEC §10), en todas las páginas del comercio:
 * - Pulso cada 5 s (también al volver a la pestaña). Si cambió algún pedido, recarga los datos.
 * - Mientras haya pedidos sin ver: banner, campana con contador en el navbar, título que
 *   parpadea y, con los avisos prendidos, sonido repetido y una notificación del sistema por pedido.
 * - «Visto» (o aceptar/rechazar) apaga la alarma para esos pedidos.
 * - Si se corta internet o vence la sesión, lo dice: un panel que no recibe pedidos no puede
 *   verse igual que uno que sí (ADR 0079).
 *
 * Los avisos se prenden y se apagan con un solo botón (ADR 0099): la alarma y las notificaciones
 * de este dispositivo van juntas. El estado vive en `OrderAlertsProvider` (en el layout del
 * comercio) y lo muestran: `AlertsToggle` y `NotificationBell` en el navbar, `AlertBanner` arriba
 * del contenido, `AlertsIntro` (la primera vez, en Pedidos) y `AlertPreferences` en «Mi comercio».
 *
 * Límite conocido: con la pestaña en segundo plano el navegador puede espaciar el pulso hasta
 * 1 por minuto. El push con la pestaña cerrada llega después (ADR 0008).
 */

interface Waiting {
  id: string;
  code: string;
  createdAt: string;
  acceptDeadlineAt: string | null;
  acknowledged: boolean;
}

interface Pulse {
  version: string;
  activeCount: number;
  waiting: Waiting[];
}

interface AlertsState {
  merchantId: string;
  unseen: Waiting[];
  activeCount: number;
  /** Alarma y notificaciones de este dispositivo: van juntas. */
  alertsOn: boolean;
  audioBlocked: boolean;
  acking: boolean;
  connection: Connection;
  /** Ya eligió si los quiere: si no, la primera vez se le pregunta. */
  alertsChosen: boolean;
  push: ReturnType<typeof usePushDevice>;
  runAction: RunAction;
  acknowledge: () => void;
  enableAlerts: () => void;
  disableAlerts: () => void;
}

/** Cómo está el pulso: anda, no llega al servidor, o la sesión venció. */
type Connection = "ok" | "lost" | "expired";

/**
 * Corre una Server Action que cambia el tablero. Con la versión que devuelve, el aviso en vivo de
 * ese mismo cambio no vuelve a pedir todo; un corte de red vuelve como mensaje.
 */
type RunAction = <T extends { version?: string }>(action: () => Promise<T>) => Promise<T | { message: string }>;

const PULSE_MS = 5_000;
/** Sin respuesta en este tiempo, la consulta cuenta como fallida (wifi conectado pero sin internet). */
const PULSE_TIMEOUT_MS = 10_000;
/** Con el canal en vivo abierto, el pulso queda de respaldo. */
const PULSE_LIVE_MS = 60_000;
const BEEP_EVERY_MS = 4_000;
const SOUND_KEY = "pedilo.alerts.sound";
const BASE_TITLE = "Voyya Comercios";

const AlertsContext = createContext<AlertsState | null>(null);

function useAlerts(): AlertsState {
  const ctx = useContext(AlertsContext);
  if (!ctx) throw new Error("Falta OrderAlertsProvider en el layout del comercio");
  return ctx;
}

/** Avisos de este dispositivo, para la guía «Poné tu comercio en marcha» (ADR 0101). */
export function useDeviceAlerts() {
  const { alertsOn, audioBlocked, push, enableAlerts } = useAlerts();
  return { alertsOn, audioBlocked, pushState: push.state, enableAlerts };
}

/**
 * Lee el comercio de la URL. Va en su propio Suspense: `useParams` fuera de uno bloquea el
 * prerender del layout entero (cacheComponents).
 */
function MerchantIdReader({ onChange }: { onChange: (id: string) => void }) {
  const { merchantId } = useParams<{ merchantId: string }>();
  useEffect(() => onChange(merchantId), [merchantId, onChange]);
  return null;
}

export function OrderAlertsProvider({ children }: { children: ReactNode }) {
  const [merchantId, setMerchantId] = useState("");
  const router = useRouter();
  const [pulse, setPulse] = useState<Pulse | null>(null);
  const alertsOn = useSyncExternalStore(subscribePrefs, () => localStorage.getItem(SOUND_KEY) === "on", () => false);
  const alertsChosen = useSyncExternalStore(subscribePrefs, () => localStorage.getItem(SOUND_KEY) !== null, () => true);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [connection, setConnection] = useState<Connection>("ok");
  const notifications = useSyncExternalStore(subscribePrefs, notificationPermission, () => "unsupported" as const);
  const push = usePushDevice(merchantId);
  const [acking, startAck] = useTransition();
  const gate = useRef(createRefreshGate());
  const live = useRef(false);
  const notified = useRef(new Set<string>());
  const audio = useRef<AudioContext | null>(null);

  const unseen = pulse?.waiting.filter((w) => !w.acknowledged) ?? [];
  const unseenKey = unseen.map((w) => w.id).join(",");

  // Pulso.
  useEffect(() => {
    if (!merchantId) return;
    let stopped = false;
    let timer: number | undefined;
    let failures = 0;
    gate.current = createRefreshGate();

    const failed = () => {
      failures++;
      // Un fallo suelto no es un corte; dos seguidos, o el navegador sin red, sí.
      if (!stopped && (failures > 1 || !navigator.onLine)) setConnection("lost");
    };
    const check = async () => {
      window.clearTimeout(timer);
      try {
        const res = await fetch(`/api/m/${merchantId}/orders/pulse`, { cache: "no-store", signal: AbortSignal.timeout(PULSE_TIMEOUT_MS) });
        if (stopped) return;
        if (res.status === 401 || res.redirected) {
          // Se sigue probando: puede volver a entrar desde otra pestaña.
          failures = 0;
          setConnection("expired");
        } else if (res.ok) {
          const next = (await res.json()) as Pulse;
          if (stopped) return;
          failures = 0;
          setConnection("ok");
          if (gate.current.seen(next.version)) router.refresh();
          setPulse(next);
        } else failed();
      } catch {
        failed();
      }
      // Con el canal en vivo abierto, el pulso es solo un respaldo; si está fallando, se insiste.
      if (stopped) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(check, live.current && failures === 0 ? PULSE_LIVE_MS : PULSE_MS);
    };

    // Canal en vivo (SSE, ADR 0059): un aviso dispara el pulso ya, con su sonido y su refresco.
    let source: EventSource | null = null;
    let retry: number | undefined;
    let backoff = 5_000;
    let soon: number | undefined;
    const pulseSoon = () => {
      window.clearTimeout(soon);
      soon = window.setTimeout(() => void check(), 250);
    };
    const connect = async () => {
      if (stopped || typeof EventSource === "undefined") return;
      const url = await liveUrl(merchantId);
      if (stopped) return;
      if (!url) {
        retry = window.setTimeout(() => void connect(), (backoff = Math.min(backoff * 2, 120_000)));
        return;
      }
      source = new EventSource(url);
      source.addEventListener("ready", () => {
        live.current = true;
        backoff = 5_000;
      });
      source.addEventListener("orders", pulseSoon);
      source.addEventListener("chat", (e) => {
        pulseSoon();
        window.dispatchEvent(new CustomEvent(LIVE_CHAT_EVENT, { detail: JSON.parse((e as MessageEvent<string>).data) }));
      });
      source.onerror = () => {
        // Cortes cortos los reconecta el navegador; si se cerró (p. ej. venció el pase), uno nuevo.
        if (source?.readyState !== EventSource.CLOSED) return;
        live.current = false;
        source = null;
        retry = window.setTimeout(() => void connect(), backoff);
        backoff = Math.min(backoff * 2, 120_000);
      };
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };

    const onOffline = () => setConnection("lost");

    void check();
    void connect();
    window.addEventListener("offline", onOffline);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onVisible);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.clearTimeout(retry);
      window.clearTimeout(soon);
      source?.close();
      live.current = false;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onVisible);
      window.removeEventListener("offline", onOffline);
    };
  }, [merchantId, router]);

  // Sin red, abrir otra sección dejaría la página de error del navegador en lugar del tablero.
  useEffect(() => {
    if (connection !== "lost") return;
    const stay = (e: MouseEvent) => {
      if (navigator.onLine || !(e.target instanceof Element)) return;
      const link = e.target.closest<HTMLAnchorElement>("a[href]");
      if (link && link.origin === window.location.origin && link.target !== "_blank") e.preventDefault();
    };
    document.addEventListener("click", stay, true);
    return () => document.removeEventListener("click", stay, true);
  }, [connection]);

  const runAction = useCallback<RunAction>(
    async (action) => {
      const current = gate.current;
      let version: string | undefined;
      current.begin();
      try {
        const result = await withConnection(action);
        if ("version" in result) version = result.version;
        return result;
      } finally {
        if (current.end(version)) router.refresh();
      }
    },
    [router],
  );

  // Sonido: el navegador solo permite audio después de un toque del usuario.
  const ensureAudio = useCallback(() => {
    if (!audio.current) {
      const ctx = new AudioContext();
      ctx.onstatechange = () => setAudioBlocked(ctx.state !== "running");
      audio.current = ctx;
    }
    if (audio.current.state === "suspended") void audio.current.resume();
  }, []);

  useEffect(() => {
    if (!alertsOn) return;
    const unlock = () => ensureAudio();
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    // Al abrir el panel se prueba si puede sonar: si no, se avisa ahora y no cuando ya entró un pedido.
    const probe = window.setTimeout(() => {
      ensureAudio();
      setAudioBlocked(audio.current?.state !== "running");
    }, 500);
    return () => {
      window.clearTimeout(probe);
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [alertsOn, ensureAudio]);

  // Alarma mientras haya pedidos sin ver.
  useEffect(() => {
    if (connection !== "ok") {
      document.title = connection === "expired" ? "⚠ Volvé a ingresar" : "⚠ Sin conexión";
      return;
    }
    if (!unseenKey) {
      document.title = pulse && pulse.activeCount > 0 ? `(${pulse.activeCount}) ${BASE_TITLE}` : BASE_TITLE;
      return;
    }
    const count = unseenKey.split(",").length;
    let flip = false;
    const titleTimer = window.setInterval(() => {
      flip = !flip;
      document.title = flip ? `🔔 ${count === 1 ? "Pedido nuevo" : `${count} pedidos nuevos`}` : BASE_TITLE;
    }, 1_000);

    let beepTimer: number | undefined;
    if (alertsOn) {
      const ring = () => {
        const ctx = audio.current;
        if (ctx?.state === "running") beep(ctx);
        else setAudioBlocked(true);
      };
      ring();
      beepTimer = window.setInterval(ring, BEEP_EVERY_MS);
    }
    return () => {
      window.clearInterval(titleTimer);
      window.clearInterval(beepTimer);
      document.title = BASE_TITLE;
    };
  }, [unseenKey, alertsOn, pulse, connection]);

  // Una notificación del sistema por pedido nuevo, con los avisos prendidos.
  useEffect(() => {
    if (!alertsOn || notifications !== "granted") return;
    // Si este dispositivo apagó «Pedidos nuevos» (ADR 0070), tampoco aparece con la pestaña abierta.
    if (localStorage.getItem(MUTED_KEY)?.includes("ORDERS")) return;
    for (const w of unseen) {
      if (notified.current.has(w.id)) continue;
      notified.current.add(w.id);
      const n = new Notification("Pedido nuevo en Voyya", {
        body: `${w.code}: aceptalo o rechazalo desde el panel.`,
        tag: `order-${w.id}`,
        requireInteraction: true,
      });
      n.onclick = () => {
        window.focus();
        router.push(`/m/${merchantId}/orders`);
        n.close();
      };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- se dispara por la lista de ids, no por cada pulso
  }, [unseenKey, notifications, alertsOn]);

  /**
   * Un toque prende todo: la alarma (el toque es el que el navegador pide para sonar) y las
   * notificaciones, que piden permiso en ese mismo toque.
   */
  const enableAlerts = () => {
    setPref(SOUND_KEY, "on");
    ensureAudio();
    if (audio.current) beep(audio.current); // prueba: que el comercio escuche cómo suena
    if (push.state === "off") push.enable();
    else if ("Notification" in window && Notification.permission === "default") void Notification.requestPermission();
  };
  const disableAlerts = () => {
    setPref(SOUND_KEY, "off");
    if (push.state === "on") push.disable();
  };
  const acknowledge = () => {
    const ids = unseen.map((w) => w.id);
    startAck(async () => {
      const result = await runAction(() => acknowledgeOrders(merchantId, ids));
      if ("ok" in result && result.ok) {
        setPulse((p) => (p ? { ...p, waiting: p.waiting.map((w) => (ids.includes(w.id) ? { ...w, acknowledged: true } : w)) } : p));
      }
    });
  };

  return (
    <AlertsContext.Provider
      value={{
        merchantId,
        unseen,
        activeCount: pulse?.activeCount ?? 0,
        alertsOn,
        audioBlocked,
        acking,
        connection,
        alertsChosen,
        push,
        runAction,
        acknowledge,
        enableAlerts,
        disableAlerts,
      }}
    >
      <Suspense fallback={null}>
        <MerchantIdReader onChange={setMerchantId} />
      </Suspense>
      {children}
    </AlertsContext.Provider>
  );
}

/** Para los formularios del tablero: como `useActionState`, pasando por `runAction`. */
export function useBoardAction(action: (prev: FormState, formData: FormData) => Promise<FormState & { version?: string }>) {
  const { runAction } = useAlerts();
  return useActionState<FormState, FormData>((prev, formData) => runAction(() => action(prev, formData)), initialFormState);
}

export const useRunAction = () => useAlerts().runAction;

/** Arriba de todo y fijo: el panel no está recibiendo pedidos, por la conexión o por la sesión. */
export function ConnectionNotice() {
  const { connection } = useAlerts();
  if (connection === "ok") return null;
  return (
    <div
      role="alert"
      className="sticky top-16 z-40 flex flex-wrap items-center gap-3 rounded-lg bg-destructive px-4 py-3 text-white"
    >
      <CloudOff className="size-5 shrink-0" aria-hidden />
      {connection === "lost" ? (
        <div className="min-w-0 flex-1 basis-56">
          <p className="font-semibold">Sin conexión</p>
          <p className="text-sm">No están entrando pedidos a esta pantalla. Cuando vuelva internet, se actualiza sola.</p>
        </div>
      ) : (
        <>
          <div className="min-w-0 flex-1 basis-56">
            <p className="font-semibold">Se venció tu sesión</p>
            <p className="text-sm">No te estamos avisando de los pedidos nuevos.</p>
          </div>
          <Link href="/login?reason=expired" className="rounded-md bg-white px-3 py-2 text-sm font-semibold text-destructive">
            Volver a ingresar
          </Link>
        </>
      )}
    </div>
  );
}

/**
 * En Pedidos, una sola vez por dispositivo: los avisos vienen apagados y el comercio tiene que
 * elegir. Cerrarlo cuenta como «Ahora no»; después se cambia con el parlante del navbar.
 */
export function AlertsIntro() {
  const { alertsChosen, push, enableAlerts, disableAlerts } = useAlerts();
  // Ya tenía las notificaciones de antes del botón único: se toma como que los quiere.
  useEffect(() => {
    if (!alertsChosen && push.state === "on") setPref(SOUND_KEY, "on");
  }, [alertsChosen, push.state]);
  const open = !alertsChosen && push.state !== "loading" && push.state !== "on";
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && disableAlerts()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/40 transition-opacity duration-200 ease-out data-ending-style:opacity-0 data-ending-style:duration-150 data-starting-style:opacity-0" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 grid w-[calc(100%-2rem)] max-w-sm -translate-1/2 gap-5 rounded-2xl bg-background p-6 text-center shadow-xl ring-1 ring-foreground/10 outline-none transition-[scale,opacity] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] data-ending-style:scale-[0.97] data-ending-style:opacity-0 data-ending-style:duration-150 data-starting-style:scale-[0.96] data-starting-style:opacity-0 motion-reduce:data-ending-style:scale-100 motion-reduce:data-starting-style:scale-100">
          <span aria-hidden className="mx-auto flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
            <BellRing className="size-6" />
          </span>
          <div className="grid gap-1.5">
            <Dialog.Title className="text-lg font-semibold tracking-tight text-balance">¿Te avisamos cuando entra un pedido?</Dialog.Title>
            <Dialog.Description className="text-sm text-pretty text-muted-foreground">
              Suena una alarma y te llega una notificación a este dispositivo, aunque estés en otra pestaña.
            </Dialog.Description>
          </div>
          <div className="grid gap-2">
            <Button type="button" size="lg" className="pointer-coarse:h-11" onClick={enableAlerts}>
              Activar avisos
            </Button>
            <Dialog.Close render={<Button type="button" variant="ghost" size="lg" className="pointer-coarse:h-11" />}>Ahora no</Dialog.Close>
          </div>
          <p className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
            Lo cambiás cuando quieras con <Volume2 className="size-3.5" aria-label="el parlante" /> de arriba.
          </p>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * En el navbar, como en el admin: un toque prende la alarma y las notificaciones, otro las apaga.
 * Si el navegador todavía no deja sonar, un punto ámbar lo marca hasta que se toque la página.
 */
export function AlertsToggle() {
  const { alertsOn, audioBlocked, push, enableAlerts, disableAlerts } = useAlerts();
  const blocked = alertsOn && (audioBlocked || push.state === "denied");
  const label = !alertsOn
    ? "Avisos apagados: tocá para que suene y te lleguen notificaciones"
    : audioBlocked
      ? "Avisos prendidos. Tocá cualquier parte de la página para que pueda sonar la alarma"
      : push.state === "denied"
        ? "Suena la alarma, pero el navegador bloquea las notificaciones: permitilas desde el candado de la barra de direcciones"
        : "Avisos prendidos: tocá para apagarlos";
  return (
    <button
      type="button"
      aria-pressed={alertsOn}
      aria-label={label}
      title={label}
      onClick={alertsOn ? disableAlerts : enableAlerts}
      disabled={push.pending}
      className={cn(
        "relative inline-flex size-9 items-center justify-center rounded-lg pointer-coarse:size-11",
        "transition-[background-color,color,scale] duration-150 ease-out active:scale-[0.97] motion-reduce:active:scale-100",
        "hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-60",
        alertsOn ? "text-foreground" : "text-muted-foreground",
      )}
    >
      {alertsOn ? <Volume2 className="size-5" aria-hidden /> : <VolumeX className="size-5" aria-hidden />}
      {blocked && <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-amber-500 ring-2 ring-background" aria-hidden />}
    </button>
  );
}

/** Aviso arriba del contenido mientras haya pedidos sin ver. */
export function AlertBanner() {
  const { unseen } = useAlerts();
  return unseen.length > 0 ? <NewOrdersBanner /> : null;
}

/** Con más de estos, los códigos no se leen: alcanza con el número. */
const CODES_SHOWN = 3;

/** Una sola línea de alto: en el celular, «Aceptar» tiene que quedar a la vista. */
function NewOrdersBanner() {
  const { merchantId, unseen, alertsOn, audioBlocked, acking, acknowledge } = useAlerts();
  const orders = `/m/${merchantId}/orders`;
  const pathname = usePathname();
  const scope = useSearchParams().get("scope");
  const onBoard = pathname === orders && scope !== "done";
  const count = unseen.length;
  return (
    <div className="grid gap-2">
      <div role="alert" className="flex items-center gap-3 rounded-lg bg-primary py-2 pr-2 pl-4 text-primary-foreground">
        <BellRing className={cn("size-5 shrink-0 animate-pulse motion-reduce:animate-none", !onBoard && "max-sm:hidden")} aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="leading-snug font-semibold">
            {count === 1 ? "Pedido nuevo" : `${count} pedidos nuevos`}
            {count <= CODES_SHOWN && (
              <span className="hidden font-mono sm:inline">: {unseen.map((w) => w.code).join(", ")}</span>
            )}
          </p>
          <DeadlineHint deadline={unseen[0]!.acceptDeadlineAt} several={count > 1} />
        </div>
        {!onBoard && (
          <Link
            href={orders}
            className="inline-flex h-9 shrink-0 items-center rounded-lg bg-primary-foreground px-3 text-sm font-semibold text-primary pointer-coarse:h-11"
          >
            Ver pedidos
          </Link>
        )}
        <Button
          type="button"
          variant="outline"
          className="border-primary-foreground/50 bg-transparent text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground"
          onClick={acknowledge}
          disabled={acking}
          title="Apaga la alarma. El pedido sigue esperando que lo aceptes."
        >
          Visto
        </Button>
      </div>
      {alertsOn && audioBlocked && (
        <p className="text-sm font-medium text-destructive">Tocá cualquier parte de la página para que suene la alarma.</p>
      )}
    </div>
  );
}

/** Campana del navbar: solo los avisos. Contador de pedidos sin ver y, al abrirla, la lista con «Visto». */
export function NotificationBell() {
  const { merchantId, unseen, activeCount, acking, acknowledge } = useAlerts();
  const count = unseen.length;
  const label = count === 0 ? "Avisos" : count === 1 ? "Avisos: 1 pedido nuevo" : `Avisos: ${count} pedidos nuevos`;

  return (
    <Popover.Root>
      <Popover.Trigger
        aria-label={label}
        className="relative inline-flex size-9 items-center justify-center rounded-lg text-muted-foreground pointer-coarse:size-11 transition-[background-color,color,scale] duration-150 ease-out active:scale-[0.97] motion-reduce:active:scale-100 hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none data-[popup-open]:bg-muted"
      >
        {count > 0 ? <BellRing className="size-5 text-foreground" aria-hidden /> : <Bell className="size-5" aria-hidden />}
        {count > 0 && (
          <span className="absolute -top-0.5 -right-0.5 flex min-w-4.5 items-center justify-center rounded-full bg-destructive px-1 text-[11px] leading-4.5 font-semibold text-white tabular-nums ring-2 ring-background">
            {count}
          </span>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={8} className="z-50">
          <Popover.Popup className="max-h-[min(36rem,var(--available-height))] w-80 origin-(--transform-origin) overflow-y-auto rounded-xl border bg-background p-1 text-sm shadow-lg outline-none transition-[scale,opacity] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] data-ending-style:scale-[0.97] data-ending-style:opacity-0 data-ending-style:duration-100 data-starting-style:scale-[0.97] data-starting-style:opacity-0 motion-reduce:data-ending-style:scale-100 motion-reduce:data-starting-style:scale-100">
            <Popover.Title className="px-3 pt-2 pb-1 font-semibold">Avisos</Popover.Title>
            {count === 0 ? (
              <p className="px-3 pb-3 text-muted-foreground">
                No hay pedidos nuevos.
                {activeCount > 0 && ` Tenés ${activeCount === 1 ? "1 pedido" : `${activeCount} pedidos`} en curso.`}
              </p>
            ) : (
              <>
                <ul className="grid">
                  {unseen.map((w) => (
                    <li key={w.id}>
                      <Popover.Close
                        nativeButton={false}
                        render={<Link href={`/m/${merchantId}/orders`} />}
                        className="flex items-center justify-between gap-3 rounded-lg px-3 py-2 hover:bg-muted"
                      >
                        <span>
                          Pedido nuevo <span className="font-mono font-medium">{w.code}</span>
                        </span>
                        <MinutesLeft deadline={w.acceptDeadlineAt} />
                      </Popover.Close>
                    </li>
                  ))}
                </ul>
                <div className="flex gap-2 px-3 py-2">
                  <Popover.Close nativeButton={false} render={<Link href={`/m/${merchantId}/orders`} />} className="flex-1">
                    <span className="flex h-8 items-center justify-center rounded-lg bg-primary text-sm font-medium text-primary-foreground">
                      Ver pedidos
                    </span>
                  </Popover.Close>
                  <Button type="button" size="sm" variant="outline" onClick={acknowledge} disabled={acking}>
                    {acking ? "…" : "Marcar como vistos"}
                  </Button>
                </div>
              </>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/**
 * En «Mi comercio» (ADR 0070 y 0099): el mismo interruptor del navbar y, con las notificaciones
 * activas, qué temas recibir. Vale para este navegador: cada dispositivo se configura aparte.
 */
export function AlertPreferences() {
  const { alertsOn, audioBlocked, push, enableAlerts, disableAlerts } = useAlerts();
  return (
    <div className="grid gap-4 text-sm">
      <PreferenceRow
        title="Avisos en este dispositivo"
        hint={
          alertsOn && audioBlocked
            ? "Tocá cualquier parte de la página para que el navegador deje sonar la alarma."
            : "Suena una alarma mientras haya pedidos nuevos sin ver y te llegan notificaciones, aunque el panel esté cerrado."
        }
        checked={alertsOn}
        onChange={(on) => (on ? enableAlerts() : disableAlerts())}
      />

      {alertsOn && push.state !== "unconfigured" && push.state !== "loading" && (
        <section className="grid gap-2" aria-label="Notificaciones">
          {/* Prendió los avisos pero la suscripción no se hizo (falló, o los prendió antes de que hubiera notificaciones). */}
          {push.state === "off" && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <p className="flex-1 basis-48 text-muted-foreground">Suena la alarma, pero las notificaciones no se activaron en este dispositivo.</p>
              <Button type="button" size="sm" variant="outline" onClick={push.enable} disabled={push.pending}>
                {push.pending ? "Activando…" : "Probar de nuevo"}
              </Button>
            </div>
          )}
          {push.state === "on" && (
            <>
              <h3 className="font-medium">Qué notificaciones recibir</h3>
              <ul className="grid gap-2.5 py-1">
                {MERCHANT_ALERT_TOPICS.map((t) => (
                  <li key={t.topic}>
                    <PreferenceRow
                      title={t.label}
                      hint={t.hint}
                      checked={!push.muted.includes(t.topic)}
                      onChange={(on) => push.toggleTopic(t.topic, on)}
                      small
                    />
                  </li>
                ))}
              </ul>
              <Button type="button" size="sm" variant="outline" className="justify-self-start" onClick={push.test} disabled={push.pending}>
                Mandar una de prueba
              </Button>
            </>
          )}
          {push.state === "denied" && (
            <p className="text-muted-foreground">
              Suena la alarma, pero el navegador bloquea las notificaciones para el panel. Permitilas desde el candado de la barra de
              direcciones y recargá la página.
            </p>
          )}
          {push.state === "unsupported" && (
            <p className="text-muted-foreground">
              Suena la alarma, pero este navegador no recibe notificaciones con el panel cerrado. En iPhone, agregá el panel a la
              pantalla de inicio y abrilo desde ahí.
            </p>
          )}
          {push.message && <p className="text-muted-foreground" role="status">{push.message}</p>}
        </section>
      )}
    </div>
  );
}

/** Una opción con su explicación y un interruptor a la derecha. */
function PreferenceRow({
  title,
  hint,
  checked,
  onChange,
  small,
}: {
  title: string;
  hint: string;
  checked: boolean;
  onChange: (on: boolean) => void;
  small?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <div className="grid flex-1 gap-0.5">
        <span id={`${id}-title`} className={cn(small ? "" : "font-medium")}>
          {title}
        </span>
        <span id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </span>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-hint`}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative mt-0.5 inline-flex h-5 w-9 shrink-0 after:absolute after:-inset-3 items-center rounded-full transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none motion-reduce:transition-none",
          checked ? "bg-primary" : "bg-muted-foreground/30",
        )}
      >
        <span
          aria-hidden
          className={cn(
            "size-4 rounded-full bg-background transition-transform motion-reduce:transition-none",
            checked ? "translate-x-[18px]" : "translate-x-0.5",
          )}
        />
      </button>
    </div>
  );
}

function DeadlineHint({ deadline, several }: { deadline: string | null; several: boolean }) {
  const minutes = useMinutesLeft(deadline);
  if (minutes === null) return null;
  const when = minutes > 0 ? `vence en ${minutes} min` : "está por vencer";
  return <p className="text-sm opacity-90">{several ? `Uno ${when}` : `${when[0]!.toUpperCase()}${when.slice(1)}`}</p>;
}

function MinutesLeft({ deadline }: { deadline: string | null }) {
  const minutes = useMinutesLeft(deadline);
  if (minutes === null) return null;
  return <span className="text-xs text-muted-foreground">{minutes > 0 ? `vence en ${minutes} min` : "por vencer"}</span>;
}

// ---------------------------------------------------------------------------
// Preferencias del navegador (sonido, permiso de notificaciones) y reloj
// ---------------------------------------------------------------------------

const PREFS_EVENT = "pedilo:alert-prefs";

function subscribePrefs(onChange: () => void) {
  window.addEventListener(PREFS_EVENT, onChange);
  window.addEventListener("storage", onChange); // otra pestaña cambió el sonido
  window.addEventListener("focus", onChange); // permiso cambiado desde la barra del navegador
  return () => {
    window.removeEventListener(PREFS_EVENT, onChange);
    window.removeEventListener("storage", onChange);
    window.removeEventListener("focus", onChange);
  };
}

function setPref(key: string, value: string) {
  localStorage.setItem(key, value);
  window.dispatchEvent(new Event(PREFS_EVENT));
}

const notificationPermission = (): NotificationPermission | "unsupported" =>
  "Notification" in window ? Notification.permission : "unsupported";

const CLOCK_MS = 15_000;
function subscribeClock(onChange: () => void) {
  const id = window.setInterval(onChange, CLOCK_MS);
  return () => window.clearInterval(id);
}
// Redondeado a 15 s: el snapshot es estable entre renders.
const clockSnapshot = () => Math.floor(Date.now() / CLOCK_MS) * CLOCK_MS;

/** Minutos que faltan hasta `deadline`, actualizado cada 15 s (null sin plazo o en el servidor). */
export function useMinutesLeft(deadline: string | null): number | null {
  const now = useSyncExternalStore(subscribeClock, clockSnapshot, () => null);
  if (!deadline || now === null) return null;
  return Math.max(0, Math.ceil((new Date(deadline).getTime() - now) / 60_000));
}

/** Dos tonos cortos (sin archivo de audio). */
function beep(ctx: AudioContext) {
  const start = ctx.currentTime;
  for (const [i, freq] of [880, 660, 880].entries()) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "square";
    osc.frequency.value = freq;
    const t = start + i * 0.18;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.17);
  }
}
