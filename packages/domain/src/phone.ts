/**
 * Teléfonos de Argentina para entrar con el número (ADR 0077). El código por WhatsApp o SMS se
 * manda al formato internacional de celular: +54 9 + característica + número (10 dígitos).
 */

/**
 * «3491 555123», «03491 555123», «+54 9 3491 555123» o «549 3491 555123» → «+5493491555123».
 * El «15» no se puede sacar solo (la característica tiene de 2 a 4 dígitos): por eso se pide
 * el número sin 0 y sin 15. `null` si no quedan 10 dígitos.
 */
export function toArgentineMobile(input: string): string | null {
  let d = input.replace(/\D/g, "");
  if (d.startsWith("549")) d = d.slice(3);
  else if (d.startsWith("54") && d.length === 12) d = d.slice(2);
  else if (d.startsWith("0")) d = d.slice(1);
  return /^[1-9]\d{9}$/.test(d) ? `+549${d}` : null;
}

/** «+5493491555123» o «5493491555123» → «3491 555123»: los 10 dígitos, para mostrar o precargar. */
export function localArgentinePhone(e164: string | null | undefined): string {
  const d = (e164 ?? "").replace(/\D/g, "").slice(-10);
  if (d.length !== 10) return "";
  return `${d.slice(0, 4)} ${d.slice(4)}`;
}
