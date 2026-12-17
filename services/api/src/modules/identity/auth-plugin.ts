import type { FastifyReply, FastifyRequest } from "fastify";
import fp from "fastify-plugin";

import type { Db } from "../../db/client";
import { forbidden, unauthorized } from "../../lib/errors";
import { UserStatus } from "./schema";
import { type AuthContext, isAdmin, resolveUser } from "./service";
import { InvalidTokenError, type TokenVerifier } from "./token-verifier";

declare module "fastify" {
  interface FastifyRequest {
    /** Usuario autenticado, o `null` si el request no trae token. */
    auth: AuthContext | null;
  }
}

interface AuthPluginOptions {
  db: Db;
  tokenVerifier: TokenVerifier;
  /** Recordar al usuario unos segundos (ADR 0095). Apagado en los tests. */
  remember?: boolean;
}

/**
 * Al abrir la app salen diez pedidos juntos con el mismo token, y las apps consultan cada pocos
 * segundos: sin esto, buscar al usuario era más de la mitad de las consultas a la base. Una
 * suspensión o un cambio de rol tarda como mucho esto en notarse.
 */
const REMEMBER_MS = 10_000;
const MAX_REMEMBERED = 5_000;

/**
 * Lee `Authorization: Bearer <token>`, lo verifica y carga el usuario y sus roles.
 * Sin token: `request.auth = null` (las rutas públicas siguen funcionando).
 * Token inválido o vencido: 401 siempre, aunque la ruta sea pública.
 */
export const authPlugin = fp<AuthPluginOptions>(
  async (app, { db, tokenVerifier, remember = false }) => {
    app.decorateRequest("auth", null);

    const resolve = async (token: string) => resolveUser(db, await tokenVerifier.verify(token));
    const known = new Map<string, { at: number; auth: Promise<AuthContext> }>();
    const resolveShared = (token: string): Promise<AuthContext> => {
      const hit = known.get(token);
      if (hit && Date.now() - hit.at < REMEMBER_MS) return hit.auth;
      known.delete(token);
      // El más viejo primero: los tokens que ya no se usan salen solos.
      if (known.size >= MAX_REMEMBERED) known.delete(known.keys().next().value!);
      const auth = resolve(token);
      known.set(token, { at: Date.now(), auth });
      // Un token rechazado o un corte de la base no se recuerdan.
      auth.catch(() => known.delete(token));
      return auth;
    };

    app.addHook("onRequest", async (request) => {
      const header = request.headers.authorization;
      if (!header) return;

      const match = /^Bearer\s+(.+)$/i.exec(header);
      if (!match?.[1]) throw unauthorized("Formato de Authorization inválido");

      let auth: AuthContext;
      try {
        auth = await (remember ? resolveShared(match[1]) : resolve(match[1]));
      } catch (err) {
        if (err instanceof InvalidTokenError) {
          // El motivo (firma, emisor, audiencia, vencido) sirve para diagnosticar; el token nunca se registra.
          request.log.warn({ reason: err.message }, "token rechazado");
          throw unauthorized("Token inválido o vencido");
        }
        throw err;
      }

      if (auth.status === UserStatus.SUSPENDED) throw forbidden("Usuario suspendido");
      request.auth = auth;
    });
  },
  { name: "auth" },
);

/** Hook `onRequest` de ruta: exige usuario autenticado. Corre antes de validar el body, así un anónimo no aprende la forma del endpoint. */
export async function requireAuth(request: FastifyRequest, _reply: FastifyReply) {
  if (!request.auth) throw unauthorized();
}

/** Hook `onRequest` de ruta: exige rol de plataforma ADMIN. */
export async function requireAdmin(request: FastifyRequest, _reply: FastifyReply) {
  if (!request.auth) throw unauthorized();
  if (!isAdmin(request.auth)) throw forbidden();
}

/** Devuelve el usuario autenticado; usar solo detrás de `requireAuth`/`requireAdmin`. */
export function authOf(request: FastifyRequest): AuthContext {
  if (!request.auth) throw unauthorized();
  return request.auth;
}
