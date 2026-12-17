import { Image } from "expo-image";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { type ComponentRef, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, type TextInput as RNTextInput, StyleSheet, View } from "react-native";

import { localArgentinePhone, toArgentineMobile } from "@pedilo/domain";

import {
  AuthHeading,
  AuthScreen,
  CodeInput,
  EMAIL_PATTERN,
  EmailInput,
  ErrorNotice,
  Field,
  PasswordInput,
  PhoneInput,
  PrimaryButton,
  TextLink,
} from "@/components/auth-ui";
import { AppleLogo, GoogleLogo } from "@/components/brand-logos";
import { Icon } from "@/components/icon";
import { Text } from "@/components/text";
import type { AccountReason } from "@/lib/account";
import { authConfigured, type PhoneChannel, type SignInProvider, useAuth } from "@/lib/auth";
import { appleSignInEnabled, phoneSignInEnabled, privacyPolicyUrl } from "@/lib/config";
import { font, radius, space, useTheme } from "@/lib/theme";

/** Qué muestra la pantalla. */
type View_ =
  | { kind: "form" }
  | { kind: "email" }
  | { kind: "phoneCode"; phone: string; channel: PhoneChannel }
  | { kind: "code"; email: string }
  | { kind: "password" }
  | { kind: "confirmSent"; email: string }
  | { kind: "forgot" }
  | { kind: "resetSent"; email: string };

/** Para qué se pide la cuenta (ADR 0072): el título lo dice. */
const TITLES: Record<AccountReason | "default", { title: string; lede: string }> = {
  order: { title: "Ingresá para confirmar tu pedido", lede: "Tu carrito queda como está." },
  favorite: { title: "Ingresá para guardar tus favoritos", lede: "Los vas a ver también desde otros celulares." },
  orders: { title: "Ingresá para ver tus pedidos", lede: "Con tu cuenta ves todos, también los de otros celulares." },
  default: { title: "Ingresá a Voyya", lede: "Con tu cuenta pedís sin volver a cargar tus datos." },
};

const CODE_PATTERN = /^\d{6,10}$/;

/**
 * Ingreso (ADR 0026, ADR 0072). La app se navega sin cuenta: esta hoja se abre al confirmar un
 * pedido, al guardar un favorito o desde «Cuenta», y al entrar se cierra y vuelve a donde estaba.
 * El celular aparece solo si está activado (`lib/config.ts`).
 * - Celular (ADR 0077), lo primero: le llega un código por WhatsApp (o SMS) y lo escribe acá. El
 *   número queda verificado: no hace falta email.
 * - Google o Apple (solo en iPhone): un toque.
 * - Email: le llega un código y lo escribe acá, sin abrir links. Sirve para ingresar y para crear
 *   la cuenta.
 * - Contraseña: para las cuentas que ya tienen una.
 */
export default function LoginScreen() {
  const t = useTheme();
  const router = useRouter();
  const { reason } = useLocalSearchParams<{ reason?: AccountReason }>();
  const { status, signIn, sendEmailCode, verifyEmailCode, sendPhoneCode, verifyPhoneCode, signInWithPassword, resendConfirmation, sendPasswordReset } =
    useAuth();
  const [view, setView] = useState<View_>({ kind: "form" });
  const [busy, setBusy] = useState<SignInProvider | "email" | "phone" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [resent, setResent] = useState(false);
  const passwordInput = useRef<ComponentRef<typeof RNTextInput>>(null);

  const close = () => (router.canGoBack() ? router.back() : router.replace("/"));
  // Al abrirse la sesión vuelve a donde estaba. Si le falta el nombre y el teléfono, `_layout`
  // abre el registro enseguida.
  useEffect(() => {
    if (status === "signedIn") close();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al cambiar la sesión
  }, [status]);

  const cleanEmail = email.trim().toLowerCase();
  const mobile = toArgentineMobile(phone);
  const emailOk = EMAIL_PATTERN.test(cleanEmail);
  const copy = TITLES[reason ?? "default"] ?? TITLES.default;

  const go = (next: View_) => {
    setError(null);
    setResent(false);
    setView(next);
  };

  const withProvider = async (provider: SignInProvider) => {
    setError(null);
    setBusy(provider);
    const result = await signIn(provider);
    setBusy(null);
    if (result !== null && result !== "cancelled") setError(result);
  };

  const requestCode = async () => {
    if (!emailOk || busy) return;
    setError(null);
    setBusy("email");
    const failed = await sendEmailCode(cleanEmail);
    setBusy(null);
    if (failed) setError(failed);
    else {
      setCode("");
      go({ kind: "code", email: cleanEmail });
    }
  };

  const submitCode = async (sentTo: string, value = code) => {
    const clean = value.replace(/\D/g, "");
    if (!CODE_PATTERN.test(clean) || busy) return;
    setError(null);
    setBusy("email");
    const failed = await verifyEmailCode(sentTo, clean);
    setBusy(null);
    if (failed) setError(failed);
  };

  const requestPhoneCode = async (to: string | null, channel: PhoneChannel) => {
    if (!to || busy) return;
    setError(null);
    setBusy("phone");
    const failed = await sendPhoneCode(to, channel);
    setBusy(null);
    if (failed) setError(failed);
    else {
      setCode("");
      go({ kind: "phoneCode", phone: to, channel });
    }
  };

  const submitPhoneCode = async (sentTo: string, value = code) => {
    const clean = value.replace(/\D/g, "");
    if (!CODE_PATTERN.test(clean) || busy) return;
    setError(null);
    setBusy("phone");
    const failed = await verifyPhoneCode(sentTo, clean);
    setBusy(null);
    if (failed) setError(failed);
  };

  const submitPassword = async () => {
    if (!emailOk || !password || busy) return;
    setError(null);
    setBusy("email");
    const result = await signInWithPassword(cleanEmail, password);
    setBusy(null);
    if (result?.kind === "confirm") go({ kind: "confirmSent", email: result.email });
    else if (result?.kind === "error") setError(result.message);
  };

  const requestReset = async () => {
    if (!emailOk || busy) return;
    setError(null);
    setBusy("email");
    const failed = await sendPasswordReset(cleanEmail);
    setBusy(null);
    if (failed) setError(failed);
    else go({ kind: "resetSent", email: cleanEmail });
  };

  const resend = async (send: () => Promise<string | null>) => {
    setError(null);
    const failed = await send();
    if (failed) setError(failed);
    else setResent(true);
  };

  const closeButton = router.canGoBack() ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Cerrar"
      onPress={close}
      hitSlop={8}
      style={[styles.close, { backgroundColor: t.surface }]}
    >
      <Icon name="close" size={20} color={t.text} />
    </Pressable>
  ) : null;

  // --- Escribe el código que le llegó por email ---
  if (view.kind === "code") {
    const sentTo = view.email;
    return (
      <AuthScreen>
        {closeButton}
        <AuthHeading
          icon="note"
          title="Revisá tu email"
          lede={
            <>
              Te mandamos un código a <Text style={{ color: t.text, fontWeight: "700" }}>{sentTo}</Text>. Escribilo acá.
            </>
          }
        />
        <View style={styles.stack}>
          <CodeInput
            value={code}
            onChangeText={(v) => {
              const clean = v.replace(/\D/g, "");
              setCode(clean);
              // Con los 6 dígitos (o al pegarlo) entra solo.
              if (clean.length === 6) void submitCode(sentTo, clean);
            }}
            autoFocus
            returnKeyType="go"
            onSubmitEditing={() => void submitCode(sentTo)}
          />
          {error && <ErrorNotice message={error} />}
          <PrimaryButton
            label="Ingresar"
            busy={busy === "email"}
            disabled={!CODE_PATTERN.test(code) || busy !== null}
            onPress={() => void submitCode(sentTo)}
          />
          <TextLink
            label={resent ? "Te mandamos otro código" : "Mandar otro código"}
            disabled={resent}
            onPress={() => void resend(() => sendEmailCode(sentTo))}
          />
          <TextLink label="Usar otro email" onPress={() => go({ kind: "email" })} />
        </View>
      </AuthScreen>
    );
  }

  // --- Escribe el código que le llegó al celular ---
  if (view.kind === "phoneCode") {
    const { phone: sentTo, channel } = view;
    return (
      <AuthScreen>
        {closeButton}
        <AuthHeading
          icon="note"
          title={channel === "whatsapp" ? "Revisá tu WhatsApp" : "Revisá tus mensajes"}
          lede={
            <>
              Te mandamos un código al <Text style={{ color: t.text, fontWeight: "700" }}>{localArgentinePhone(sentTo)}</Text>
              {channel === "whatsapp" ? " por WhatsApp" : " por SMS"}. Escribilo acá.
            </>
          }
        />
        <View style={styles.stack}>
          <CodeInput
            value={code}
            onChangeText={(v) => {
              const clean = v.replace(/\D/g, "");
              setCode(clean);
              if (clean.length === 6) void submitPhoneCode(sentTo, clean);
            }}
            autoFocus
            returnKeyType="go"
            onSubmitEditing={() => void submitPhoneCode(sentTo)}
          />
          {error && <ErrorNotice message={error} />}
          <PrimaryButton
            label="Ingresar"
            busy={busy === "phone"}
            disabled={!CODE_PATTERN.test(code) || busy !== null}
            onPress={() => void submitPhoneCode(sentTo)}
          />
          {channel === "whatsapp" ? (
            <TextLink label="No me llegó: mandarlo por SMS" onPress={() => void requestPhoneCode(sentTo, "sms")} />
          ) : (
            <TextLink
              label={resent ? "Te mandamos otro código" : "Mandar otro código"}
              disabled={resent}
              onPress={() => void resend(() => sendPhoneCode(sentTo, "sms"))}
            />
          )}
          <TextLink label="Usar otro número" onPress={() => go({ kind: "form" })} />
        </View>
      </AuthScreen>
    );
  }

  // --- Le mandamos un email: confirmar la cuenta o elegir otra contraseña ---
  if (view.kind === "confirmSent" || view.kind === "resetSent") {
    const reset = view.kind === "resetSent";
    const sentTo = view.email;
    return (
      <AuthScreen>
        {closeButton}
        <AuthHeading
          icon="check"
          title="Revisá tu email"
          lede={
            reset ? (
              <>
                Si hay una cuenta con <Text style={{ color: t.text, fontWeight: "700" }}>{sentTo}</Text>, te llega un link para elegir una
                contraseña nueva. Abrilo desde este celular.
              </>
            ) : (
              <>
                Te mandamos un link a <Text style={{ color: t.text, fontWeight: "700" }}>{sentTo}</Text>. Abrilo desde este celular para
                confirmar tu cuenta.
              </>
            )
          }
        />
        <View style={styles.stack}>
          <PrimaryButton label="Volver a ingresar" onPress={() => go({ kind: reset ? "password" : "email" })} />
          <TextLink
            label={resent ? "Te mandamos otro email" : "Mandar el email de nuevo"}
            disabled={resent}
            onPress={() => void resend(() => (reset ? sendPasswordReset(sentTo) : resendConfirmation(sentTo)))}
          />
        </View>
        {error && <ErrorNotice message={error} />}
      </AuthScreen>
    );
  }

  // --- Olvidó la contraseña: pide el link ---
  if (view.kind === "forgot") {
    return (
      <AuthScreen>
        {closeButton}
        <AuthHeading title="Elegí una contraseña nueva" lede="Te mandamos un link a tu email para cambiarla." />
        <View style={styles.stack}>
          <Field label="Email">
            <EmailInput value={email} onChangeText={setEmail} returnKeyType="send" onSubmitEditing={() => void requestReset()} autoFocus />
          </Field>
          {error && <ErrorNotice message={error} />}
          <PrimaryButton label="Mandarme el link" busy={busy === "email"} disabled={!emailOk || busy !== null} onPress={() => void requestReset()} />
          <TextLink label="Volver" onPress={() => go({ kind: "password" })} />
        </View>
      </AuthScreen>
    );
  }

  // --- Cuentas que ya tienen contraseña ---
  if (view.kind === "password") {
    return (
      <AuthScreen>
        {closeButton}
        <AuthHeading title="Ingresá con tu contraseña" />
        <View style={styles.stack}>
          <Field label="Email">
            <EmailInput value={email} onChangeText={setEmail} returnKeyType="next" onSubmitEditing={() => passwordInput.current?.focus()} />
          </Field>
          <Field label="Contraseña">
            <PasswordInput
              inputRef={passwordInput}
              isNew={false}
              value={password}
              onChangeText={setPassword}
              placeholder="Tu contraseña"
              returnKeyType="go"
              onSubmitEditing={() => void submitPassword()}
            />
          </Field>
          <TextLink label="¿Olvidaste tu contraseña?" align="end" onPress={() => go({ kind: "forgot" })} />
          {error && <ErrorNotice message={error} />}
          <PrimaryButton label="Ingresar" busy={busy === "email"} disabled={!emailOk || !password || busy !== null} onPress={() => void submitPassword()} />
          <TextLink label="Mejor con un código por email" onPress={() => go({ kind: "email" })} />
        </View>
      </AuthScreen>
    );
  }

  // --- Con email: código o contraseña ---
  if (view.kind === "email") {
    return (
      <AuthScreen>
        {closeButton}
        <AuthHeading title="Ingresá con tu email" />
        <View style={styles.stack}>
          <Field label="Email" hint="Te mandamos un código para entrar. Si no tenés cuenta, se crea sola.">
            <EmailInput value={email} onChangeText={setEmail} returnKeyType="send" onSubmitEditing={() => void requestCode()} autoFocus />
          </Field>
          {error && <ErrorNotice message={error} />}
          <PrimaryButton label="Mandarme un código" busy={busy === "email"} disabled={!emailOk || busy !== null} onPress={() => void requestCode()} />
          <TextLink label="Tengo contraseña" onPress={() => go({ kind: "password" })} />
          <TextLink label="Mejor con mi celular" onPress={() => go({ kind: "form" })} />
        </View>
      </AuthScreen>
    );
  }

  // --- Ingresar o crear la cuenta: el celular primero, si está activado (ADR 0077) ---
  return (
    <AuthScreen>
      {closeButton}
      {/* El ícono de la app (ADR 0074) en lugar del nombre escrito. */}
      <Image source={require("../../assets/images/icon-small.webp")} style={styles.brandIcon} accessibilityLabel="Voyya" />
      <Text style={[styles.title, { color: t.text }]} accessibilityRole="header">
        {copy.title}
      </Text>
      <Text style={[styles.lede, { color: t.muted }]}>{copy.lede}</Text>

      {!authConfigured ? (
        <ErrorNotice message="El ingreso no está configurado en esta versión de la app." />
      ) : (
        <>
          {phoneSignInEnabled && (
            <>
              <View style={styles.stack}>
                <Field label="Tu celular" hint="Con característica, sin 0 ni 15. Te llega un código por WhatsApp. Si no tenés cuenta, se crea sola.">
                  <PhoneInput value={phone} onChangeText={setPhone} returnKeyType="send" onSubmitEditing={() => void requestPhoneCode(mobile, "whatsapp")} />
                </Field>
                {error && <ErrorNotice message={error} />}
                <PrimaryButton
                  label="Mandarme el código"
                  busy={busy === "phone"}
                  disabled={!mobile || busy !== null}
                  onPress={() => void requestPhoneCode(mobile, "whatsapp")}
                />
              </View>

              <View style={styles.divider} accessible accessibilityLabel="O con otra cuenta">
                <View style={[styles.rule, { backgroundColor: t.border }]} />
                <Text style={[styles.dividerText, { color: t.muted }]}>o con otra cuenta</Text>
                <View style={[styles.rule, { backgroundColor: t.border }]} />
              </View>
            </>
          )}

          <View style={styles.stack}>
            {!phoneSignInEnabled && error && <ErrorNotice message={error} />}
            <ProviderButton provider="google" label="Continuar con Google" busy={busy === "google"} disabled={busy !== null} onPress={() => void withProvider("google")} />
            {appleSignInEnabled && (
              <ProviderButton provider="apple" label="Continuar con Apple" busy={busy === "apple"} disabled={busy !== null} onPress={() => void withProvider("apple")} />
            )}
            {phoneSignInEnabled ? (
              <TextLink label="Con mi email" onPress={() => go({ kind: "email" })} />
            ) : (
              <PrimaryButton label="Continuar con mi email" disabled={busy !== null} onPress={() => go({ kind: "email" })} />
            )}
          </View>
        </>
      )}
      {privacyPolicyUrl && <TextLink label="Política de privacidad" onPress={() => void WebBrowser.openBrowserAsync(privacyPolicyUrl!)} />}
    </AuthScreen>
  );
}

/**
 * Botones de Google y Apple según sus pautas de marca: Google blanco con borde gris y su «G» a
 * color; Apple negro con el logo y el texto en blanco.
 */
function ProviderButton({
  provider,
  label,
  busy,
  disabled,
  onPress,
}: {
  provider: SignInProvider;
  label: string;
  busy: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const apple = provider === "apple";
  const fg = apple ? "#FFFFFF" : "#1F1F1F";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, busy }}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [styles.provider, apple ? styles.apple : styles.google, { opacity: disabled && !busy ? 0.5 : pressed ? 0.8 : 1 }]}
    >
      <View style={styles.logo}>{busy ? <ActivityIndicator color={fg} /> : apple ? <AppleLogo size={19} color={fg} /> : <GoogleLogo size={19} />}</View>
      <Text style={[styles.providerLabel, { color: fg }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  close: { alignSelf: "flex-end", width: 38, height: 38, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  brandIcon: { width: 64, height: 64, borderRadius: 16 },
  title: { fontFamily: font.display, fontWeight: "800", fontSize: 26, lineHeight: 31, letterSpacing: -0.4 },
  lede: { fontSize: 16, lineHeight: 23, marginTop: -space.sm, marginBottom: space.sm },
  stack: { gap: space.md },

  provider: {
    minHeight: 52,
    borderRadius: radius.pill,
    flexDirection: "row",
    gap: space.md,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.lg,
  },
  google: { backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#747775" },
  apple: { backgroundColor: "#000000" },
  logo: { width: 20, height: 20, alignItems: "center", justifyContent: "center" },
  providerLabel: { fontSize: 16, fontWeight: "700" },

  divider: { flexDirection: "row", alignItems: "center", gap: space.md },
  rule: { flex: 1, height: StyleSheet.hairlineWidth },
  dividerText: { fontSize: 14 },
});
