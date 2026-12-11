/** Extiende app.json con credenciales de compilación que solo viven en el entorno de EAS. */
module.exports = ({ config }) => ({
  ...config,
  android: {
    ...config.android,
    ...(process.env.GOOGLE_SERVICES_JSON ? { googleServicesFile: process.env.GOOGLE_SERVICES_JSON } : {}),
  },
  plugins: [
    ...(config.plugins ?? []),
    [
      "@sentry/react-native/expo",
      {
        url: "https://sentry.io/",
        note: "Set SENTRY_AUTH_TOKEN in the EAS build environment.",
        organization: "voyya",
        project: "pedilo-courier-mobile",
      },
    ],
  ],
});
