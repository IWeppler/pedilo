import * as Sentry from "@sentry/react-native";
import { useState } from "react";
import { View } from "react-native";

import { Text } from "@/components/text";
import { Button } from "@/components/ui";
import { useTheme } from "@/lib/theme";

/** QA-only route enabled in EAS preview to verify delivery to the mobile Sentry project. */
export default function SentryCheckScreen() {
  const t = useTheme();
  const [eventId, setEventId] = useState<string>();
  if (process.env.EXPO_PUBLIC_SENTRY_TEST_MODE !== "true") return null;

  return (
    <View style={{ flex: 1, justifyContent: "center", gap: 16, padding: 24, backgroundColor: t.background }}>
      <Text style={{ color: t.text, fontSize: 22, fontWeight: "700" }}>Verificar Sentry</Text>
      <Text style={{ color: t.muted }}>Envía un error de prueba a Sentry. No incluye datos de cuenta ni del pedido.</Text>
      <Button
        label={eventId ? "Enviar otro error" : "Enviar error de prueba"}
        onPress={() => setEventId(Sentry.captureException(new Error("Pedilo mobile Sentry verification"), { tags: { verification: "mobile-onboarding" } }))}
      />
      {eventId && <Text style={{ color: t.muted }}>Evento enviado: {eventId}</Text>}
    </View>
  );
}
