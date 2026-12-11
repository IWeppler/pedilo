/**
 * Extiende `app.json` con lo que sale de variables de entorno (app.json no puede leerlas).
 *
 * - `GOOGLE_MAPS_ANDROID_API_KEY`: clave del Maps SDK for Android para el mapa del seguimiento
 *   (ADR 0022). En Expo Go no hace falta; en los builds de EAS se carga como variable del entorno
 *   (`eas env:create`). Sin clave, el mapa de Android se ve gris en un build propio.
 */
module.exports = ({ config }) => ({
  ...config,
  android: {
    ...config.android,
    ...(process.env.GOOGLE_SERVICES_JSON ? { googleServicesFile: process.env.GOOGLE_SERVICES_JSON } : {}),
  },
  plugins: [
    ...(config.plugins ?? []),
    "./plugins/with-android-workmanager-r8-fix",
    ["react-native-maps", { androidGoogleMapsApiKey: process.env.GOOGLE_MAPS_ANDROID_API_KEY ?? "" }],
    [
      "@sentry/react-native/expo",
      {
        url: "https://sentry.io/",
        note: "Set SENTRY_AUTH_TOKEN in the EAS build environment.",
        organization: "voyya",
        project: "pedilo-customer-mobile",
      },
    ],
  ],
});
