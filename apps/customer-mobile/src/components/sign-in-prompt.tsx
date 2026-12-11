import { useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";

import { Icon, type IconName } from "@/components/icon";
import { Text } from "@/components/text";
import { Button } from "@/components/ui";
import type { AccountReason } from "@/lib/account";
import { font, radius, space, useTheme } from "@/lib/theme";

/**
 * Lo que ve quien navega sin cuenta (ADR 0072) donde la cuenta hace falta: qué gana al ingresar y
 * un botón que abre el ingreso. Al entrar, vuelve acá.
 */
export function SignInPrompt({ icon, title, lede, reason }: { icon: IconName; title: string; lede: string; reason: AccountReason }) {
  const t = useTheme();
  const router = useRouter();
  return (
    <View style={[styles.card, { backgroundColor: t.surface }]}>
      <View style={[styles.icon, { backgroundColor: t.accentSoft }]}>
        <Icon name={icon} size={24} color={t.accent} />
      </View>
      <Text style={[styles.title, { color: t.text }]} accessibilityRole="header">
        {title}
      </Text>
      <Text style={[styles.lede, { color: t.muted }]}>{lede}</Text>
      <Button label="Ingresar" onPress={() => router.push({ pathname: "/login", params: { reason } })} style={{ alignSelf: "stretch" }} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.lg, padding: space.xl, gap: space.md, alignItems: "flex-start" },
  icon: { width: 48, height: 48, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  title: { fontFamily: font.display, fontSize: 22, lineHeight: 27, fontWeight: "800", letterSpacing: -0.3 },
  lede: { fontSize: 15, lineHeight: 22, marginTop: -space.xs },
});
