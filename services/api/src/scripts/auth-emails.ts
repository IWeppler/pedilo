/** Escribe las plantillas de los emails de la cuenta en `docs/emails-supabase/`, listas para pegar en Supabase. */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { AUTH_EMAILS, authEmailFile } from "../modules/notifications/auth-emails";

const dir = join(import.meta.dirname, "../../../../docs/emails-supabase");
await mkdir(dir, { recursive: true });
for (const e of AUTH_EMAILS) {
  await writeFile(join(dir, e.file), authEmailFile(e));
  console.log(`${e.file} → ${e.template} · asunto: ${e.subject}`);
}
