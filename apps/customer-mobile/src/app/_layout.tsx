import { ApiError } from "@pedilo/api-client";
import * as Sentry from "@sentry/react-native";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { useFonts } from "expo-font";
import * as Notifications from "expo-notifications";
import { Stack, usePathname, useRouter } from "expo-router";
import * as SplashScreen from "expo-splash-screen";

import { BrandSplash } from "@/components/brand-splash";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform } from "react-native";

import { fontAssets } from "@/components/text";
import { ConnectionBanner } from "@/components/connection-banner";
import { ErrorState, Loading } from "@/components/ui";
import { AnalyticsProvider, identifyCustomer, resetAnalytics } from "@/lib/analytics";
import { useAccountOrders, useCustomerProfile } from "@/lib/api";
import { AuthProvider, useAuth } from "@/lib/auth";
import { CartProvider } from "@/lib/cart";
import { DeliveryAddressProvider } from "@/lib/addresses";
import { CityProvider } from "@/lib/city";
import { markLaunchReady } from "@/lib/launch";
import { MyOrdersProvider, useMyOrders } from "@/lib/my-orders";
import { loadAppearance, useTheme } from "@/lib/theme";

// Sin DSN, Sentry queda apagado. El DSN es público; el token de subida vive solo en el entorno de EAS.
Sentry.init({
  dsn: process.env.EXPO_PUBLIC_SENTRY_DSN,
  enabled: Boolean(process.env.EXPO_PUBLIC_SENTRY_DSN),
  sendDefaultPii: false,
  environment: __DEV__ ? "development" : "production",
  tracesSampleRate: __DEV__ ? 1 : 0.1,
});

// La pantalla de inicio queda hasta que la entrada de marca (BrandSplash) está lista para reemplazarla.
void SplashScreen.preventAutoHideAsync();

/**
 * Tocar un aviso abre la pantalla que trae (el seguimiento del pedido). Con la app abierta, un aviso
 * de un pedido lo vuelve a traer al momento, sin esperar la próxima consulta.
 */
function NotificationRouter() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const response = Notifications.useLastNotificationResponse();
  useEffect(() => {
    const url = response?.notification.request.content.data?.url;
    if (typeof url === "string" && url.startsWith("/order/")) router.push(url as never);
  }, [response, router]);
  useEffect(() => {
    const sub = Notifications.addNotificationReceivedListener((n) => {
      const url = n.request.content.data?.url;
      if (typeof url === "string" && url.startsWith("/order/")) {
        void queryClient.invalidateQueries({ queryKey: ["order", url.slice("/order/".length)] });
      }
    });
    return () => sub.remove();
  }, [queryClient]);
  return null;
}

/** Trae los pedidos hechos con la cuenta desde otros celulares (ADR 0026). */
function AccountSync() {
  const accountOrders = useAccountOrders(true);
  const { merge } = useMyOrders();
  useEffect(() => {
    if (!accountOrders.data) return;
    merge(accountOrders.data.map((o) => ({ id: o.id, token: o.trackingToken, code: o.code, merchantName: o.merchantName, createdAt: o.createdAt })));
  }, [accountOrders.data, merge]);
  return null;
}

/**
 * Entró pero le falta el nombre y el teléfono (ADR 0072): abre el registro una vez por sesión. Pasa
 * al volver del ingreso (Google, Apple o el código del email) o al abrir la app con esa sesión.
 */
function RegisterPrompt({ userId }: { userId: string }) {
  const router = useRouter();
  const prompted = useRef<string | null>(null);
  useEffect(() => {
    if (prompted.current === userId) return;
    prompted.current = userId;
    router.push("/register");
  }, [userId, router]);
  return null;
}

/**
 * La app se navega sin cuenta (ADR 0072): comercios, productos y carrito. La cuenta se pide al
 * confirmar el pedido, al guardar un favorito o para ver los pedidos de la cuenta; el ingreso y
 * el registro se abren como hojas y, al terminar, vuelven a donde estaba.
 */
function Routes() {
  const t = useTheme();
  const queryClient = useQueryClient();
  const { status, recovering, signOut, user } = useAuth();
  const signedIn = status === "signedIn";
  // Volvió del link de «¿Olvidaste tu contraseña?»: primero elige la nueva.
  const resetting = signedIn && recovering;
  const profile = useCustomerProfile(signedIn && !resetting);
  // Al salir, no queda nada de la cuenta anterior en memoria.
  useEffect(() => {
    if (status === "signedOut") {
      queryClient.removeQueries({ queryKey: ["customer"] });
      resetAnalytics();
    }
  }, [status, queryClient]);

  // Analítica (ADR 0062): con el perfil completo, los eventos se unen a la cuenta (solo su id) y
  // se respeta «No compartir datos de uso».
  const [booted, setBooted] = useState(false);
  const analyticsUserId = signedIn && !resetting && profile.data ? user?.id : undefined;
  const analyticsOptOut = profile.data?.analyticsOptOut ?? false;
  useEffect(() => {
    if (analyticsUserId) identifyCustomer(analyticsUserId, analyticsOptOut);
  }, [analyticsUserId, analyticsOptOut]);

  // La carga tapa solo la apertura: después, ingresar no desmonta la navegación (el carrito queda
  // abierto debajo del ingreso y se vuelve a él).
  const booting = status === "loading" || (signedIn && !resetting && profile.isPending);
  if (!booting && !booted) setBooted(true);
  // La entrada de marca espera al inicio, que avisa cuando tiene sus datos. Cualquier otra primera
  // pantalla (elegir ciudad, un pedido abierto desde un aviso, un error) se muestra enseguida.
  const pathname = usePathname();
  const bootFailed = signedIn && !resetting && profile.isError && !profile.data;
  useEffect(() => {
    if (!booting && (bootFailed || pathname !== "/")) markLaunchReady();
  }, [booting, bootFailed, pathname]);
  if (booting && !booted) return <Loading />;
  if (bootFailed) {
    const err = profile.error;
    // La API no acepta la sesión (venció o es de otro proyecto): reintentar no sirve, hay que volver a entrar.
    if (err instanceof ApiError && err.status === 401) {
      return <ErrorState message="Tu sesión ya no es válida. Ingresá de nuevo." onRetry={() => void signOut()} retryLabel="Volver a ingresar" />;
    }
    return (
      <ErrorState
        message={
          err instanceof ApiError
            ? `Voyya respondió con un error (${err.status}). Probá de nuevo en un rato.`
            : "No pudimos conectar con Voyya. Revisá tu conexión."
        }
        onRetry={() => void profile.refetch()}
      />
    );
  }
  const registered = signedIn && !resetting && profile.data != null;
  const needsRegister = signedIn && !resetting && profile.data === null;

  return (
    <>
      {registered && <AccountSync />}
      {needsRegister && user && <RegisterPrompt userId={user.id} />}
      <ConnectionBanner />
      {/* Los avisos push solo existen en el celular; en web esta API no está. */}
      {registered && Platform.OS !== "web" && <NotificationRouter />}
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: t.background } }}>
        <Stack.Protected guard={resetting}>
          <Stack.Screen name="reset-password" />
        </Stack.Protected>
        <Stack.Protected guard={!resetting}>
          {/* Sin cuenta: se navega y se arma el pedido. */}
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="city" options={MODAL} />
          <Stack.Screen name="merchant/[slug]" />
          <Stack.Screen name="product/[slug]/[productId]" options={MODAL} />
          <Stack.Screen name="cart" />
          {/* Recién pedido, la confirmación aparece en su lugar, sin una pantalla que entra deslizándose. */}
          <Stack.Screen
            name="order/[id]"
            options={({ route }) => ({ animation: (route.params as { celebrate?: string } | undefined)?.celebrate === "1" ? "fade" : "default" })}
          />
          <Stack.Screen name="pay/[orderId]" options={MODAL} />
          <Stack.Screen name="address" options={MODAL} />
          <Stack.Screen name="address-edit" options={MODAL} />
          <Stack.Screen name="login" options={MODAL} />
          <Stack.Screen name="register" options={MODAL} />
        </Stack.Protected>
        <Stack.Protected guard={registered}>
          {/* Con cuenta. */}
          <Stack.Screen name="chat/[orderId]" />
          <Stack.Screen name="account" options={MODAL} />
          <Stack.Screen name="notifications" />
          <Stack.Screen name="favorites" options={MODAL} />
          <Stack.Screen name="delete-account" options={MODAL} />
        </Stack.Protected>
        <Stack.Screen name="auth/callback" />
        {process.env.EXPO_PUBLIC_SENTRY_TEST_MODE === "true" && <Stack.Screen name="sentry-check" />}
      </Stack>
    </>
  );
}

/**
 * Pantallas que suben desde abajo (ficha, ciudad, cuenta, direcciones). En iOS, la hoja nativa.
 * En Android se fija «slide_from_bottom»: la animación por defecto del sistema suma un fondo
 * oscuro que se ve deslizarse con la pantalla.
 */
const MODAL = {
  presentation: "modal",
  animation: Platform.OS === "android" ? "slide_from_bottom" : "default",
} as const;

function RootLayout() {
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } }),
  );
  const [fontsLoaded, fontError] = useFonts(fontAssets);
  const fontsReady = fontsLoaded || Boolean(fontError);
  // Claro u oscuro fijado en «Cuenta» (ADR 0073): se aplica antes de mostrar nada, sin parpadeo.
  const [appearanceReady, setAppearanceReady] = useState(false);
  useEffect(() => {
    void loadAppearance().finally(() => setAppearanceReady(true));
  }, []);
  const ready = fontsReady && appearanceReady;
  // Entrada animada sobre el catálogo (ADR 0074): se monta junto con la app y se va sola.
  const [introDone, setIntroDone] = useState(false);
  const finishIntro = useCallback(() => setIntroDone(true), []);

  // Si una fuente no carga, la app sigue con la del sistema en vez de quedarse trabada.
  if (!ready) return null;

  return (
    <AnalyticsProvider>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
      <CityProvider>
        <CartProvider>
          <MyOrdersProvider>
            <DeliveryAddressProvider>
              <StatusBar style="auto" />
              <Routes />
              {!introDone && <BrandSplash onDone={finishIntro} />}
            </DeliveryAddressProvider>
          </MyOrdersProvider>
        </CartProvider>
      </CityProvider>
      </AuthProvider>
    </QueryClientProvider>
    </AnalyticsProvider>
  );
}

export default Sentry.wrap(RootLayout);
