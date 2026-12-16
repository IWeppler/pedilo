/**
 * Diseño de los emails de Voyya (ADR 0032): lo comparten los de pedidos y reclamos, que manda la
 * API, y los de la cuenta, que manda Supabase (`auth-emails.ts`). HTML con tablas y estilos en
 * línea, que es lo que soportan todos los clientes de correo, más una versión en texto.
 */

export interface EmailContent {
  subject: string;
  text: string;
  html: string;
}

export interface EmailLayoutInput {
  /** Texto corto que los clientes de correo muestran junto al asunto. */
  preheader: string;
  title: string;
  paragraphs: string[];
  /** Código para escribir en la app. */
  code?: string;
  /** Productos del pedido, uno por renglón. */
  items?: string[];
  /** Filas «etiqueta: valor» (detalle del pedido). «Total» va destacada. */
  details?: Array<[string, string]>;
  /** Botón, si hay una URL a donde ir. */
  action?: { label: string; url: string } | null;
  /** Aclaración al pie: por qué llega el email y a quién escribirle. */
  footer?: string;
}

/** Sitio público con la política de privacidad y el logo. Cambiarlo cuando esté el dominio propio. */
const SITE_URL = "https://pedilo-merchant.vercel.app";
const LOGO_URL = `${SITE_URL}/email/voyya.png`;
const PRIVACY_URL = `${SITE_URL}/privacidad`;
const DEFAULT_FOOTER = "Este email es automático. Si necesitás algo, escribile al comercio desde la app.";

/** Paleta de la marca (ADR 0074). */
const C = { petroleo: "#02434B", boton: "#003C3B", menta: "#DDF8F2", crema: "#F8F7F2", tinta: "#151515", gris: "#6E6A64", linea: "#E6E4E0" };

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** Arma el email en texto y HTML. Todo el contenido se escapa. */
export function renderEmail(input: EmailLayoutInput): Omit<EmailContent, "subject"> {
  const details = input.details ?? [];
  const items = input.items ?? [];
  const footer = input.footer ?? DEFAULT_FOOTER;

  const text = [
    input.title,
    "",
    ...input.paragraphs.flatMap((p) => [p, ""]),
    ...(input.code ? [input.code, ""] : []),
    ...(items.length ? [...items, ""] : []),
    ...(details.length ? [...details.map(([k, v]) => `${k}: ${v}`), ""] : []),
    ...(input.action ? [`${input.action.label}: ${input.action.url}`, ""] : []),
    "—",
    `Voyya · ${footer}`,
    `Privacidad: ${PRIVACY_URL}`,
  ].join("\n");

  const row = (content: string, padding = "0 32px") => `<tr><td style="padding:${padding}">${content}</td></tr>`;
  const itemRows = items.map((i, n) => `<tr><td colspan="2" style="padding:4px 0 ${n === items.length - 1 ? 14 : 4}px;font-size:15px;line-height:1.45;color:${C.tinta}">${escapeHtml(i)}</td></tr>`);
  const detailRows = details.map(([k, v], i) => {
    const total = k === "Total";
    const top = i === 0 && items.length ? `border-top:1px solid ${C.linea};padding-top:12px` : "";
    const size = total ? "font-size:17px;font-weight:700" : "font-size:14px";
    return (
      `<tr><td valign="top" style="padding:5px 12px 5px 0;${size};color:${total ? C.tinta : C.gris};${top}">${escapeHtml(k)}</td>` +
      `<td valign="top" align="right" style="padding:5px 0;${size};color:${C.tinta};${top}">${escapeHtml(v)}</td></tr>`
    );
  });
  const summary = [...itemRows, ...detailRows];

  const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(input.title)}</title>
</head>
<body style="margin:0;padding:0;background:${C.crema};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<div style="display:none;max-height:0;overflow:hidden">${escapeHtml(input.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.crema}"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid ${C.linea};border-radius:16px;overflow:hidden">
<tr><td bgcolor="${C.petroleo}" style="padding:20px 32px;background:${C.petroleo}"><table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td style="padding-right:10px"><img src="${LOGO_URL}" width="32" height="32" alt="Voyya" style="display:block;border:0;color:#ffffff;font-size:12px"></td>
<td style="font-size:21px;font-weight:700;color:#ffffff;letter-spacing:-0.3px">Voyya</td>
</tr></table></td></tr>
${row(`<h1 style="margin:0;font-size:25px;line-height:1.25;font-weight:700;letter-spacing:-0.4px;color:${C.tinta}">${escapeHtml(input.title)}</h1>`, "32px 32px 0")}
${input.paragraphs.map((p) => row(`<p style="margin:0;font-size:16px;line-height:1.55;color:${C.tinta}">${escapeHtml(p)}</p>`, "14px 32px 0")).join("\n")}
${input.code ? row(`<div style="background:${C.menta};border-radius:12px;padding:20px 12px;text-align:center;font-size:34px;line-height:1.2;font-weight:700;letter-spacing:7px;color:${C.boton}">${escapeHtml(input.code)}</div>`, "24px 32px 0") : ""}
${summary.length ? row(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${C.linea};border-radius:12px"><tr><td style="padding:14px 18px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${summary.join("")}</table></td></tr></table>`, "24px 32px 0") : ""}
${input.action ? row(`<a href="${escapeHtml(input.action.url)}" style="display:inline-block;background:${C.boton};color:#ffffff;text-decoration:none;font-size:16px;font-weight:600;padding:14px 26px;border-radius:999px">${escapeHtml(input.action.label)}</a>`, "26px 32px 0") : ""}
<tr><td style="padding:32px 32px 28px"><p style="margin:0;border-top:1px solid ${C.linea};padding-top:18px;font-size:13px;line-height:1.55;color:${C.gris}">${escapeHtml(footer)}<br><a href="${PRIVACY_URL}" style="color:${C.gris};text-decoration:underline">Política de privacidad</a></p></td></tr>
</table></td></tr></table>
</body>
</html>`;
  return { text, html };
}
