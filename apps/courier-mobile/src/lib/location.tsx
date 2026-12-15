import { ApiError, unwrap } from "@pedilo/api-client";
import { COURIER_LOCATION_DISTANCE_M, COURIER_LOCATION_INTERVAL_MS, courierLocationStep } from "@pedilo/domain";
import Constants, { ExecutionEnvironment } from "expo-constants";
import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Linking, Platform } from "react-native";

import { api } from "./api";
// Fija la fuente del token también cuando la tarea corre sin pantallas (app cerrada).
import "./auth";

/**
 * Seguimiento en vivo (ADR 0022): mientras el repartidor tiene un reparto en curso, la app manda
 * su ubicación a Pedilo cada ~15 s (o cada 10 m). La API guarda solo el último punto y lo borra al
 * terminar; cuando responde `sharing: false` (ya no hay repartos activos) se deja de mandar.
 *
 * - **Pantalla apagada** (build propio): una tarea de `expo-location` con un servicio visible en
 *   Android (notificación fija) y el indicador de ubicación en iOS. Arranca con la app abierta, así
 *   que alcanza el permiso «mientras se usa la app»: no se pide «todo el tiempo» (ADR 0078).
 * - **Solo con la app abierta**: en Expo Go, o si el servicio no pudo arrancar.
 *
 * Antes del cartel del sistema, la app explica para qué es (`ask`).
 *
 * Es «en vivo»: un punto que no se pudo mandar no se reintenta (el siguiente lo reemplaza).
 */

export type SharingState =
  /** Sin repartos en curso. */
  | "off"
  /** Comparte también con la pantalla apagada. */
  | "background"
  /** Comparte solo con la app abierta. */
  | "foreground"
  /** Falta explicar para qué es y pedir el permiso. */
  | "ask"
  /** Sin permiso de ubicación. */
  | "denied"
  /** GPS / ubicación del teléfono apagada. */
  | "gpsOff"
  /** Web: no se comparte. */
  | "unsupported";

const TASK = "pedilo.courier.location";
const inExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
/** Expo Go en Android no permite ubicación en segundo plano: hace falta el build propio (EAS). */
export const backgroundSupported = Platform.OS !== "web" && !inExpoGo;

/** Manda un punto. `false` = la API dice que ya no hay nada que compartir. */
async function sendPoint(loc: Location.LocationObject): Promise<boolean> {
  try {
    const res = await unwrap(
      api.PUT("/v1/courier/location", {
        body: {
          lat: loc.coords.latitude,
          lng: loc.coords.longitude,
          accuracyM: loc.coords.accuracy ?? null,
          // Antigüedad según el reloj del teléfono, no su hora: un reloj mal puesto no rompe nada.
          ageMs: Math.max(0, Math.round(Date.now() - loc.timestamp)),
        },
      }),
    );
    return res.sharing;
  } catch (err) {
    // Sesión cerrada o perfil deshabilitado: no tiene sentido seguir. Sin señal: el próximo punto.
    if (err instanceof ApiError && [401, 403, 404].includes(err.status)) return false;
    return true;
  }
}

async function stopBackground(): Promise<void> {
  if (!backgroundSupported) return;
  try {
    if (await Location.hasStartedLocationUpdatesAsync(TASK)) await Location.stopLocationUpdatesAsync(TASK);
  } catch {
    // Ya estaba detenida.
  }
}

if (backgroundSupported) {
  // Tiene que definirse al cargar el módulo (antes de montar pantallas): Android puede despertar
  // la app solo para correr la tarea.
  TaskManager.defineTask<{ locations: Location.LocationObject[] }>(TASK, async ({ data, error }) => {
    if (error || !data?.locations?.length) return;
    const latest = data.locations.reduce((a, b) => (b.timestamp > a.timestamp ? b : a));
    if (!(await sendPoint(latest))) await stopBackground();
  });
}

async function startBackground(): Promise<void> {
  await Location.startLocationUpdatesAsync(TASK, {
    accuracy: Location.Accuracy.High,
    timeInterval: COURIER_LOCATION_INTERVAL_MS,
    distanceInterval: COURIER_LOCATION_DISTANCE_M,
    pausesUpdatesAutomatically: false,
    showsBackgroundLocationIndicator: true,
    activityType: Location.ActivityType.OtherNavigation,
    foregroundService: {
      notificationTitle: "Envío en curso",
      notificationBody: "Compartís tu ubicación con el comercio y el cliente hasta que termines.",
      notificationColor: "#f2681d",
      killServiceOnDestroy: false,
    },
  });
}

interface LocationSharingValue {
  state: SharingState;
  /** El repartidor leyó para qué es y acepta: abre el cartel del sistema. */
  requestPermission: () => Promise<void>;
  /** Para «denegado» sin poder volver a preguntar: abre los ajustes de la app. */
  openSettings: () => void;
  retry: () => void;
}

const LocationSharingContext = createContext<LocationSharingValue | null>(null);

/** `active`: el repartidor tiene al menos un reparto asignado y sin terminar. */
export function LocationSharingProvider({ active, children }: { active: boolean; children: ReactNode }) {
  const [current, setState] = useState<SharingState>("foreground");
  const [attempt, setAttempt] = useState(0);
  const lastSent = useRef(0);
  const state: SharingState = !active ? "off" : Platform.OS === "web" ? "unsupported" : current;
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    if (Platform.OS === "web") return;
    if (!active) {
      void stopBackground();
      return;
    }
    let cancelled = false;
    let watcher: Location.LocationSubscription | null = null;
    void (async () => {
      const permission = await Location.getForegroundPermissionsAsync();
      const step = courierLocationStep({
        granted: permission.granted,
        canAskAgain: permission.canAskAgain,
        servicesEnabled: await Location.hasServicesEnabledAsync(),
        backgroundSupported,
      });
      if (cancelled) return;
      if (step === "ask" || step === "denied" || step === "gpsOff") return setState(step);
      if (step === "background") {
        // Android solo deja arrancar el servicio con la app a la vista. Si no pudo (p. ej. el envío
        // se asignó con la app en segundo plano), sigue abajo y se reintenta al volver a abrirla.
        const started = await startBackground().then(() => true, () => false);
        if (cancelled) return;
        if (started) return setState("background");
      }

      // Solo con la app abierta.
      watcher = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, timeInterval: COURIER_LOCATION_INTERVAL_MS, distanceInterval: COURIER_LOCATION_DISTANCE_M },
        (loc) => {
          if (Date.now() - lastSent.current < COURIER_LOCATION_INTERVAL_MS / 2) return;
          lastSent.current = Date.now();
          void sendPoint(loc);
        },
      );
      if (cancelled) watcher.remove();
      else setState("foreground");
    })().catch(() => {
      if (!cancelled) setState("gpsOff");
    });
    return () => {
      cancelled = true;
      watcher?.remove();
    };
  }, [active, attempt]);

  // Al volver a la app (p. ej. de los ajustes, tras dar permiso o prender el GPS) se reintenta.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active" && stateRef.current !== "background" && stateRef.current !== "off") retry();
    });
    return () => sub.remove();
  }, [retry]);

  // Al cerrar sesión (se desmontan las pestañas) se deja de compartir.
  useEffect(() => () => void stopBackground(), []);

  const requestPermission = useCallback(async () => {
    await Location.requestForegroundPermissionsAsync().catch(() => null);
    retry();
  }, [retry]);

  const value = useMemo(
    () => ({ state, requestPermission, openSettings: () => void Linking.openSettings(), retry }),
    [state, requestPermission, retry],
  );
  return <LocationSharingContext.Provider value={value}>{children}</LocationSharingContext.Provider>;
}

export function useLocationSharing(): LocationSharingValue {
  const value = useContext(LocationSharingContext);
  if (!value) throw new Error("useLocationSharing fuera de LocationSharingProvider");
  return value;
}
