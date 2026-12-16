import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Sentry from "@sentry/react-native";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { useEffect, useState } from "react";
import { Platform } from "react-native";

import { fontAssets } from "@/components/text";
import { Loading } from "@/components/ui";
import { AuthProvider, useAuth } from "@/lib/auth";
import { AnalyticsProvider } from "@/lib/analytics";
// Registra la tarea de ubicación en segundo plano al arrancar (ADR 0022).
import "@/lib/location";
import { OutboxProvider } from "@/lib/outbox";
import { OfferNotificationRouter } from "@/lib/push";
import { SavedData } from "@/lib/saved-data";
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
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <AnalyticsProvider>
          <OutboxProvider>
            <Routes />
          </OutboxProvider>
        </AnalyticsProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default Sentry.wrap(RootLayout);

/** Sin sesión solo existe el login; con sesión, la app (el registro lo decide `(tabs)`). */
function Routes() {
  const { status, userId } = useAuth();
  const t = useTheme();
  if (status === "loading") return <Loading />;
  const signedIn = status === "signedIn";
  const screens = (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: t.background } }}>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="login" />
      </Stack.Protected>
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="register" />
        <Stack.Screen name="delete-account" />
        <Stack.Screen name="chat/[deliveryId]" />
      </Stack.Protected>
      {process.env.EXPO_PUBLIC_SENTRY_TEST_MODE === "true" && <Stack.Screen name="sentry-check" />}
      {/* Los avisos push solo existen en el celular; en web esta API no está. */}
      {signedIn && Platform.OS !== "web" && <OfferNotificationRouter />}
    </Stack>
  );
  return signedIn && userId ? <SavedData userId={userId}>{screens}</SavedData> : screens;
}
