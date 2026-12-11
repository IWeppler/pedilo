import { ApiError } from "@pedilo/api-client";
import * as Sentry from "@sentry/react-native";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { useFonts } from "expo-font";
import * as Notifications from "expo-notifications";
import { Stack, useRouter } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { useEffect, useState } from "react";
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
import { MyOrdersProvider, useMyOrders } from "@/lib/my-orders";
import { useTheme } from "@/lib/theme";

// Sin DSN, Sentry queda apagado. El DSN es público; el token de subida vive solo en el entorno de EAS.
Sentry.init({
  dsn: process.env.EXPO_PUBLIC_SENTRY_DSN,
  enabled: Boolean(process.env.EXPO_PUBLIC_SENTRY_DSN),
  sendDefaultPii: false,
  environment: __DEV__ ? "development" : "production",
  tracesSampleRate: __DEV__ ? 1 : 0.1,
});

// La pantalla de inicio queda hasta que cargan las tipografías.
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
 * Sin cuenta no se entra a la app (ADR 0026): primero el ingreso, después nombre, teléfono y
 * dirección, y recién ahí los comercios.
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
  const analyticsUserId = signedIn && !resetting && profile.data ? user?.id : undefined;
  const analyticsOptOut = profile.data?.analyticsOptOut ?? false;
  useEffect(() => {
    if (analyticsUserId) identifyCustomer(analyticsUserId, analyticsOptOut);
  }, [analyticsUserId, analyticsOptOut]);

  if (status === "loading" || (signedIn && !resetting && profile.isPending)) return <Loading />;
  if (signedIn && !resetting && profile.isError) {
    const err = profile.error;
    // La API no acepta la sesión (venció o es de otro proyecto): reintentar no sirve, hay que volver a entrar.
    if (err instanceof ApiError && err.status === 401) {
      return <ErrorState message="Tu sesión ya no es válida. Ingresá de nuevo." onRetry={() => void signOut()} retryLabel="Volver a ingresar" />;
    }
    return (
      <ErrorState
        message={
          err instanceof ApiError
            ? `Pedilo respondió con un error (${err.status}). Probá de nuevo en un rato.`
            : "No pudimos conectar con Pedilo. Revisá tu conexión."
        }
        onRetry={() => void profile.refetch()}
      />
    );
  }
  const registered = signedIn && !resetting && profile.data !== null;

  return (
    <>
      {registered && <AccountSync />}
      <ConnectionBanner />
      {/* Los avisos push solo existen en el celular; en web esta API no está. */}
      {registered && Platform.OS !== "web" && <NotificationRouter />}
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: t.background } }}>
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="login" />
        </Stack.Protected>
        <Stack.Protected guard={resetting}>
          <Stack.Screen name="reset-password" />
        </Stack.Protected>
        <Stack.Protected guard={signedIn && !resetting && !registered}>
          <Stack.Screen name="register" />
        </Stack.Protected>
        <Stack.Protected guard={registered}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="city" options={MODAL} />
          <Stack.Screen name="merchant/[slug]" />
          <Stack.Screen name="product/[slug]/[productId]" options={MODAL} />
          <Stack.Screen name="cart" />
          <Stack.Screen name="order/[id]" />
          <Stack.Screen name="pay/[orderId]" options={MODAL} />
          <Stack.Screen name="chat/[orderId]" />
          <Stack.Screen name="account" options={MODAL} />
          <Stack.Screen name="notifications" />
          <Stack.Screen name="favorites" options={MODAL} />
          <Stack.Screen name="address" options={MODAL} />
          <Stack.Screen name="address-edit" options={MODAL} />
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

  useEffect(() => {
    if (fontsReady) void SplashScreen.hideAsync();
  }, [fontsReady]);

  // Si una fuente no carga, la app sigue con la del sistema en vez de quedarse trabada.
  if (!fontsReady) return null;

  return (
    <AnalyticsProvider>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
      <CityProvider>
        <CartProvider>
          <MyOrdersProvider>
            <DeliveryAddressProvider>
              <Routes />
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
