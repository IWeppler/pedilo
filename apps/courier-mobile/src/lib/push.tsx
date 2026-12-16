import { useQueryClient } from "@tanstack/react-query";
import Constants, { ExecutionEnvironment } from "expo-constants";
import * as Device from "expo-device";
import type * as NotificationsModule from "expo-notifications";
import { useRouter } from "expo-router";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { AppState, Linking, Platform } from "react-native";

import { api } from "./api";

/**
 * Ofertas con la app cerrada (Expo Push sobre FCM, ADR 0025).
 *
 * Funciona en un build propio con el proyecto de EAS (`extra.eas.projectId`) y las credenciales de
 * FCM cargadas en EAS. En Expo Go (Android, desde el SDK 53), en un emulador o en web no hay token:
 * se omite y la bandeja sigue consultando cada 8 s con la app abierta.
 */

/**
 * `expo-notifications` se carga a mano: en Expo Go faltan módulos nativos que pide al importarse
 * (`ExpoApplication`) y un `import` normal tiraba la app entera. Sin el módulo, no hay push.
 */
const Notifications: typeof NotificationsModule | null = (() => {
  if (Platform.OS === "web") return null;
  // En Expo Go para Android (SDK 53+) el módulo se carga pero tira un error al usarse: ni se intenta.
  if (Platform.OS === "android" && Constants.executionEnvironment === ExecutionEnvironment.StoreClient) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- carga opcional
    return require("expo-notifications") as typeof NotificationsModule;
  } catch {
    return null;
  }
})();

/** Mismos ids que manda la API (`OFFER_CHANNEL_ID`, `DELIVERIES_CHANNEL_ID`). */
const OFFER_CHANNEL_ID = "offers";
const DELIVERIES_CHANNEL_ID = "deliveries";

// Con la app abierta también se muestra: puede estar en otra pestaña.
if (Notifications) {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
}

export type PushStatus = "granted" | "denied" | "unsupported";

let registeredToken: string | null = null;

const projectId = () => (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId;
const pushSupported = (): boolean => Notifications !== null && Device.isDevice && Boolean(projectId());

/** Canal propio para las ofertas: suena y aparece arriba aunque el celular esté bloqueado. */
async function ensureOfferChannel(N: typeof NotificationsModule) {
  if (Platform.OS !== "android") return;
  await N.setNotificationChannelAsync(OFFER_CHANNEL_ID, {
    name: "Ofertas de envío",
    description: "Avisa cuando hay un envío para tomar en tu ciudad.",
    importance: N.AndroidImportance.MAX,
    sound: "default",
    vibrationPattern: [0, 400, 200, 400],
    lockscreenVisibility: N.AndroidNotificationVisibility.PUBLIC,
  });
  // Novedades de tus envíos y tu cuenta (ADR 0054): un envío cancelado, la comida lista, un pago.
  await N.setNotificationChannelAsync(DELIVERIES_CHANNEL_ID, {
    name: "Tus envíos",
    description: "Avisa si se cancela un envío tuyo, si ya está listo para retirar o si un comercio te registró un pago.",
    importance: N.AndroidImportance.HIGH,
    sound: "default",
  });
}

/**
 * Pide permiso (si hace falta) y registra este celular para recibir ofertas. Best-effort: nunca
 * falla hacia afuera. Devuelve en qué quedó el permiso.
 */
export async function registerForOffers(): Promise<PushStatus> {
  if (!Notifications || !pushSupported()) return "unsupported";
  try {
    await ensureOfferChannel(Notifications);
    const current = await Notifications.getPermissionsAsync();
    const granted = current.granted || (current.canAskAgain && (await Notifications.requestPermissionsAsync()).granted);
    if (!granted) return "denied";
    const expoToken = (await Notifications.getExpoPushTokenAsync({ projectId: projectId()! })).data;
    const { error } = await api.POST("/v1/courier/push-token", { body: { expoToken } });
    if (!error) registeredToken = expoToken;
    return "granted";
  } catch {
    // Sin Google Play Services, sin red al pedir el token, etc.: la bandeja sigue consultando.
    return "unsupported";
  }
}

/** Al cerrar sesión: este celular deja de recibir ofertas de esta cuenta. */
export async function unregisterForOffers(accountDeleted = false): Promise<void> {
  const expoToken = registeredToken;
  registeredToken = null;
  // Cuenta eliminada: la API ya borró el token, y un pedido más con esta sesión volvería a crear el usuario.
  if (!expoToken || accountDeleted) return;
  await api.POST("/v1/courier/push-token/remove", { body: { expoToken } }).catch(() => undefined);
}

/** Permiso negado: se puede volver a pedir, o hay que activarlo desde los ajustes del sistema. */
export async function askAgainForOffers(): Promise<PushStatus> {
  if (!Notifications || !pushSupported()) return "unsupported";
  const current = await Notifications.getPermissionsAsync();
  if (!current.granted && !current.canAskAgain) {
    await Linking.openSettings();
    return "denied";
  }
  return registerForOffers();
}

// ---------------------------------------------------------------------------
// En la app: registro al entrar, estado del permiso y refresco al llegar una oferta
// ---------------------------------------------------------------------------

interface OfferPushValue {
  status: PushStatus | "checking";
  askAgain: () => void;
}

const OfferPushContext = createContext<OfferPushValue>({ status: "unsupported", askAgain: () => undefined });

/** Para repartidores aprobados: registra el celular y mantiene el estado del permiso. */
export function OfferPushProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<PushStatus | "checking">("checking");

  useEffect(() => {
    let cancelled = false;
    const register = () => void registerForOffers().then((s) => !cancelled && setStatus(s));
    register();
    if (!Notifications || !pushSupported()) return;
    // Volvió de los ajustes del sistema con el permiso activado: se registra sin volver a preguntar.
    const appState = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      void Notifications.getPermissionsAsync().then((p) => {
        if (p.granted) register();
        else if (!cancelled) setStatus("denied");
      });
    });
    // FCM puede rotar el token: se vuelve a registrar.
    const tokenSub = Notifications.addPushTokenListener(() => register());
    // Con la app abierta, la oferta (o la novedad de un envío) aparece sin esperar la próxima consulta.
    const received = Notifications.addNotificationReceivedListener((n) => {
      const url = n.request.content.data?.url;
      void queryClient.invalidateQueries({ queryKey: url === "/" ? ["courier", "offers"] : ["courier"] });
    });
    return () => {
      cancelled = true;
      appState.remove();
      tokenSub.remove();
      received.remove();
    };
  }, [queryClient]);

  const askAgain = useCallback(() => void askAgainForOffers().then(setStatus), []);
  const value = useMemo(() => ({ status, askAgain }), [status, askAgain]);
  return <OfferPushContext.Provider value={value}>{children}</OfferPushContext.Provider>;
}

/** La app se abrió tocando un aviso: la pantalla la decide el aviso. */
export const openedFromNotification = (): boolean => Boolean(Notifications?.getLastNotificationResponse());

export const useOfferPush = () => useContext(OfferPushContext);

/**
 * Tocar un aviso abre su pantalla: la bandeja (ofertas), «En curso» (tus envíos), «Ganancias» (tu
 * cuenta con un comercio) o el chat con el cliente. Sin el módulo (Expo Go, web) no hace nada.
 */
export const OfferNotificationRouter = Notifications ? NotificationRouter : () => null;

function NotificationRouter() {
  const router = useRouter();
  const response = Notifications!.useLastNotificationResponse();
  useEffect(() => {
    const url = response?.notification.request.content.data?.url;
    if (url === "/" || url === "/active") router.navigate(url);
    // El aviso de un pago manda «/profile», donde estaba la plata antes de «Ganancias» (ADR 0084).
    else if (url === "/profile") router.navigate("/earnings");
    // Mensaje del cliente (ADR 0058): abre la conversación de ese reparto.
    else if (typeof url === "string" && /^\/chat\/[0-9a-f-]{36}$/.test(url)) {
      router.navigate({ pathname: "/chat/[deliveryId]", params: { deliveryId: url.slice("/chat/".length) } });
    }
  }, [response, router]);
  return null;
}
