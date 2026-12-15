import Constants from "expo-constants";

/** API publicada (ADR 0024): un build sin `EXPO_PUBLIC_API_URL` nunca queda apuntando al propio teléfono. */
const PRODUCTION_API_URL = "https://pedilo.fly.dev";

/**
 * URL de la API.
 * - `EXPO_PUBLIC_API_URL` si está definida (staging/producción o una IP fija).
 * - En desarrollo, el mismo host que sirve Metro (`hostUri`, p. ej. "192.168.1.5:8081") con el
 *   puerto 4000: así el celular con Expo Go llega a la API que corre en la notebook sin configurar nada.
 */
function resolveApiUrl(): string {
  const fromEnv = process.env.EXPO_PUBLIC_API_URL;
  if (fromEnv) return fromEnv.replace(/\/+$/, "");
  if (__DEV__) {
    const host = Constants.expoConfig?.hostUri?.split(":")[0];
    return `http://${host || "localhost"}:4000`;
  }
  return PRODUCTION_API_URL;
}

export const API_URL = resolveApiUrl();

/** Política de privacidad pública (ADR 0078). Las tiendas la piden también dentro de la app. Null = sin link. */
export const privacyPolicyUrl: string | null = process.env.EXPO_PUBLIC_PRIVACY_POLICY_URL || null;

/**
 * Ingresos que necesitan configuración aparte en Supabase: se muestran recién cuando están
 * activados, para no ofrecer un botón que falla. Celular: Twilio (ADR 0077). Apple: cuenta de
 * Apple Developer (ADR 0026).
 */
export const phoneSignInEnabled = process.env.EXPO_PUBLIC_PHONE_SIGN_IN === "true";
export const appleSignInEnabled = process.env.EXPO_PUBLIC_APPLE_SIGN_IN === "true";
