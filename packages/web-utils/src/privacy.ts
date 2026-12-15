/** Quién responde por los datos personales (Ley 25.326). Sale del entorno: no se inventa ni queda en el código. */
export interface PrivacyController {
  name: string;
  email: string;
  address: string;
}

/** `null` si falta algún dato: la política de privacidad no se publica a medias. */
export function privacyController(env: Record<string, string | undefined>): PrivacyController | null {
  const name = env.PRIVACY_CONTROLLER_NAME?.trim();
  const email = env.PRIVACY_CONTACT_EMAIL?.trim();
  const address = env.PRIVACY_CONTROLLER_ADDRESS?.trim();
  if (!name || !address || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return { name, email, address };
}
