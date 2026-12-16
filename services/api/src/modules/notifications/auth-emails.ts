import { type EmailLayoutInput, renderEmail } from "./email-layout";

/**
 * Emails de la cuenta, con el mismo diseño que los de pedidos. Los manda Supabase Auth, así que acá
 * solo se arman las plantillas: `npm run emails:auth -w @pedilo/api` las escribe en
 * `docs/emails-supabase/` y se pegan en el panel de Supabase. `{{ … }}` lo completa Supabase.
 */
export interface AuthEmail {
  /** Nombre del archivo en `docs/emails-supabase/`. */
  file: string;
  /** Plantilla de Supabase (Authentication → Emails) donde se pega. */
  template: string;
  subject: string;
  content: EmailLayoutInput;
}

const CODE = "{{ .Token }}";
const LINK = "{{ .ConfirmationURL }}";
const IGNORE = "Si no lo pediste vos, podés ignorar este email.";

export const AUTH_EMAILS: AuthEmail[] = [
  {
    file: "codigo-de-ingreso.html",
    template: "Magic Link",
    subject: "Tu código para entrar a Voyya",
    content: {
      preheader: "Escribilo en la app para entrar.",
      title: "Tu código para entrar",
      paragraphs: ["Escribilo en la app. Vence pronto y sirve una sola vez. No se lo pases a nadie: desde Voyya nunca te lo vamos a pedir."],
      code: CODE,
      footer: IGNORE,
    },
  },
  {
    // La usan el código de ingreso de una cuenta nueva (apps) y el registro con contraseña (panel).
    file: "confirmar-email.html",
    template: "Confirm signup",
    subject: "Confirmá tu email en Voyya",
    content: {
      preheader: "Un paso más y tu cuenta queda lista.",
      title: "Confirmá tu email",
      paragraphs: ["Si la app te pide un código, escribí este. Si no, tocá el botón. Con cualquiera de los dos, tu cuenta queda lista."],
      code: CODE,
      action: { label: "Confirmar mi email", url: LINK },
      footer: IGNORE,
    },
  },
  {
    file: "cambiar-contrasena.html",
    template: "Reset Password",
    subject: "Cambiá tu contraseña de Voyya",
    content: {
      preheader: "Elegí una contraseña nueva.",
      title: "Elegí una contraseña nueva",
      paragraphs: ["Tocá el botón desde el mismo dispositivo donde lo pediste. El link vence pronto y sirve una sola vez."],
      action: { label: "Cambiar mi contraseña", url: LINK },
      footer: "Si no lo pediste vos, no hagas nada: tu contraseña sigue siendo la misma.",
    },
  },
];

export const authEmailFile = (e: AuthEmail): string => `${renderEmail(e.content).html}\n`;
