# Emails de la cuenta para Supabase

Se generan con `npm run emails:auth -w @pedilo/api`. No editarlos a mano: el diseño está en `services/api/src/modules/notifications/email-layout.ts` y los textos en `auth-emails.ts`.

Se pegan en Supabase → Authentication → Emails → Templates:

| Plantilla de Supabase | Archivo | Asunto |
| --- | --- | --- |
| Confirm signup | `confirmar-email.html` | Confirmá tu email en Voyya |
| Magic Link | `codigo-de-ingreso.html` | Tu código para entrar a Voyya |
| Reset Password | `cambiar-contrasena.html` | Cambiá tu contraseña de Voyya |

## Activar el envío

1. Publicar el panel de comercios: los emails cargan el logo desde `/email/voyya.png`.
2. Verificar el dominio propio en Resend (registros SPF y DKIM en el DNS).
3. En Fly, cargar `RESEND_API_KEY` y `EMAIL_FROM` (por ejemplo, `Voyya <avisos@tu-dominio>`). Opcional: `EMAIL_REPLY_TO`.
4. En Supabase → Authentication → Emails → SMTP: servidor `smtp.resend.com`, puerto 465, usuario `resend`, contraseña la clave de Resend y el mismo remitente.
5. Probar los tres emails con una cuenta real antes de abrir al público.
