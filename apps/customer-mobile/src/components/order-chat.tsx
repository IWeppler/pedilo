import { CHAT_MAX_LENGTH } from "@pedilo/domain";
import { useState } from "react";
import { FlatList, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Icon } from "@/components/icon";
import { Text, TextInput } from "@/components/text";
import { font, radius, space, useTheme } from "@/lib/theme";

export interface ChatMessage {
  id: string;
  mine: boolean;
  body: string;
  hidden: boolean;
  createdAt: string;
}

/** Hora corta de un mensaje: «21:05». */
const timeOf = (iso: string) =>
  new Intl.DateTimeFormat("es-AR", { timeZone: "America/Argentina/Buenos_Aires", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(
    new Date(iso),
  );

/**
 * Conversación del pedido (ADR 0058): burbujas, respuestas de un toque y el campo para escribir.
 * Cerrada, queda para leer. Los datos de contacto ya llegan tapados desde la API.
 */
export function OrderChat({
  title,
  subtitle,
  messages,
  open,
  closedNote,
  quickReplies,
  emptyNote,
  sending,
  error,
  onSend,
  onBack,
}: {
  title: string;
  subtitle: string;
  messages: ChatMessage[];
  open: boolean;
  closedNote: string;
  quickReplies: string[];
  emptyNote: string;
  sending: boolean;
  error: string | null;
  onSend: (body: string) => Promise<boolean>;
  onBack: () => void;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [draft, setDraft] = useState("");
  const canSend = open && !sending && draft.trim().length > 0;

  const send = async (body: string) => {
    if (!body.trim() || sending) return;
    if (await onSend(body.trim())) setDraft("");
  };

  return (
    <KeyboardAvoidingView style={[styles.screen, { backgroundColor: t.background }]} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <View style={[styles.header, { paddingTop: insets.top + space.sm, borderBottomColor: t.border }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Volver" onPress={onBack} hitSlop={8} style={[styles.round, { backgroundColor: t.surface }]}>
          <Icon name="back" size={20} color={t.text} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: t.text }]} numberOfLines={1} accessibilityRole="header">
            {title}
          </Text>
          <Text style={[styles.subtitle, { color: t.muted }]} numberOfLines={1}>
            {subtitle}
          </Text>
        </View>
      </View>

      <FlatList
        // Invertida: lo último queda abajo, junto al campo, y el teclado no lo tapa.
        inverted
        data={[...messages].reverse()}
        keyExtractor={(m) => m.id}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={[styles.emptyText, { color: t.muted }]}>{emptyNote}</Text>
          </View>
        }
        renderItem={({ item: m }) => (
          <View style={[styles.row, m.mine ? styles.rowMine : styles.rowTheirs]}>
            <View
              style={[styles.bubble, m.mine ? { backgroundColor: t.primary, borderBottomRightRadius: 6 } : { backgroundColor: t.surface, borderBottomLeftRadius: 6 }]}
              accessible
              accessibilityLabel={`${m.mine ? "Vos" : title}, ${timeOf(m.createdAt)}: ${m.body}`}
            >
              <Text selectable style={[styles.body, { color: m.mine ? t.primaryText : t.text }]}>
                {m.body}
              </Text>
              <Text style={[styles.time, { color: m.mine ? t.primaryText : t.muted }]}>{timeOf(m.createdAt)}</Text>
            </View>
            {m.hidden && (
              <Text style={[styles.hiddenNote, { color: t.muted }]}>
                Ocultamos un dato de contacto: hablen por acá, así queda todo dentro de Pedilo.
              </Text>
            )}
          </View>
        )}
      />

      {open ? (
        <View style={[styles.composer, { paddingBottom: insets.bottom + space.sm, borderTopColor: t.border, backgroundColor: t.background }]}>
          {quickReplies.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.quick} keyboardShouldPersistTaps="handled">
              {quickReplies.map((q) => (
                <Pressable
                  key={q}
                  accessibilityRole="button"
                  accessibilityHint="Lo manda ya"
                  disabled={sending}
                  onPress={() => void send(q)}
                  style={({ pressed }) => [styles.chip, { borderColor: t.border, backgroundColor: t.card, opacity: pressed ? 0.7 : 1 }]}
                >
                  <Text style={[styles.chipText, { color: t.text }]}>{q}</Text>
                </Pressable>
              ))}
            </ScrollView>
          )}
          {error && <Text style={[styles.error, { color: t.danger }]}>{error}</Text>}
          <View style={styles.inputRow}>
            <TextInput
              value={draft}
              onChangeText={setDraft}
              placeholder="Escribí un mensaje"
              placeholderTextColor={t.muted}
              multiline
              maxLength={CHAT_MAX_LENGTH}
              accessibilityLabel="Mensaje"
              style={[styles.input, { backgroundColor: t.surface, color: t.text }]}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Enviar"
              accessibilityState={{ disabled: !canSend }}
              disabled={!canSend}
              onPress={() => void send(draft)}
              style={({ pressed }) => [styles.sendButton, { backgroundColor: canSend ? t.primary : t.surface, transform: [{ scale: pressed ? 0.94 : 1 }] }]}
            >
              <Icon name="send" size={18} color={canSend ? t.primaryText : t.muted} />
            </Pressable>
          </View>
        </View>
      ) : (
        <View style={[styles.closed, { paddingBottom: insets.bottom + space.md, borderTopColor: t.border }]}>
          <Text style={[styles.subtitle, { color: t.muted, textAlign: "center" }]}>{closedNote}</Text>
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", gap: space.md, paddingHorizontal: space.lg, paddingBottom: space.md, borderBottomWidth: StyleSheet.hairlineWidth },
  round: { width: 40, height: 40, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  title: { fontFamily: font.display, fontSize: 18, fontWeight: "800" },
  subtitle: { fontSize: 13 },
  list: { padding: space.lg, gap: space.sm, flexGrow: 1 },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: space.xl, transform: [{ scaleY: -1 }] },
  emptyText: { fontSize: 15, textAlign: "center" },
  row: { maxWidth: "82%", gap: 4 },
  rowMine: { alignSelf: "flex-end", alignItems: "flex-end" },
  rowTheirs: { alignSelf: "flex-start", alignItems: "flex-start" },
  bubble: { borderRadius: 18, paddingHorizontal: space.md, paddingVertical: space.sm, gap: 2 },
  body: { fontSize: 16, lineHeight: 21 },
  time: { fontSize: 11, opacity: 0.75, alignSelf: "flex-end", fontVariant: ["tabular-nums"] },
  hiddenNote: { fontSize: 12 },
  composer: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: space.sm, gap: space.sm },
  quick: { paddingHorizontal: space.lg, gap: space.sm },
  chip: { borderWidth: 1, borderRadius: radius.pill, paddingHorizontal: space.md, paddingVertical: 8 },
  chipText: { fontSize: 14, fontWeight: "600" },
  error: { paddingHorizontal: space.lg, fontSize: 13 },
  inputRow: { flexDirection: "row", alignItems: "flex-end", gap: space.sm, paddingHorizontal: space.lg },
  input: { flex: 1, minHeight: 44, maxHeight: 120, borderRadius: 22, paddingHorizontal: space.md, paddingTop: 11, paddingBottom: 11, fontSize: 16 },
  sendButton: { width: 44, height: 44, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  closed: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: space.md, paddingHorizontal: space.xl },
});
