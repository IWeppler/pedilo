import * as WebBrowser from "expo-web-browser";
import { Linking, View } from "react-native";

import { Text } from "@/components/text";
import { Button } from "@/components/ui";
import { privacyPolicyUrl, supportEmail } from "@/lib/config";
import { space, useTheme } from "@/lib/theme";

/**
 * Cómo hablar con Voyya (ADR 0084). Con `EXPO_PUBLIC_SUPPORT_EMAIL` abre un email; sin él, la página de
 * privacidad, que tiene los datos de contacto. La dirección se puede copiar: no todos tienen una app de email.
 */
export function ContactVoyya({ subject, variant = "outline" }: { subject: string; variant?: "primary" | "outline" }) {
  const t = useTheme();
  if (supportEmail) {
    return (
      <View style={{ gap: space.sm }}>
        <Button
          label="Escribir a Voyya"
          variant={variant}
          onPress={() => void Linking.openURL(`mailto:${supportEmail}?subject=${encodeURIComponent(subject)}`).catch(() => undefined)}
        />
        <Text selectable style={{ color: t.muted, fontSize: 14, textAlign: "center" }}>
          {supportEmail}
        </Text>
      </View>
    );
  }
  if (!privacyPolicyUrl) return null;
  const url = privacyPolicyUrl;
  return <Button label="Ver cómo contactar a Voyya" variant={variant} onPress={() => void WebBrowser.openBrowserAsync(url)} />;
}
