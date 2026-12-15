import { eq } from "drizzle-orm";

import type { Db } from "../../db/client";
import { deleteChatsForOrders, deleteCourierChats } from "../chat/service";
import { AppError, conflict, ErrorCode } from "../../lib/errors";
import { type Actor, recordAudit } from "../audit/service";
import { anonymizeCourier, anonymizeDeliveriesForOrders, hasCourierProfile } from "../deliveries/service";
import { hasMerchantMembership } from "../merchants/service";
import { dropPendingCustomerEmails } from "../notifications/email";
import { forgetCourierPushTokens, forgetCustomerPushTokens } from "../notifications/service";
import { anonymizeCustomerOrders, countActiveCustomerOrders, DELETED_ADDRESS, DELETED_CUSTOMER_NAME } from "../orders/service";
import { clearCourierComments, clearCustomerComments } from "../ratings/service";
import type { AuthContext } from "./service";
import { users } from "./schema";

export interface AccountDeletionConfig {
  /** true cuando los usuarios viven en Supabase Auth (producción). */
  authInSupabase: boolean;
  /** Borra el acceso en Supabase Auth (`deleteAuthUser`); null sin la clave secreta o en modo local. */
  deleteAuthUser: ((userId: string) => Promise<void>) | null;
}

/** En desarrollo y tests sin Supabase: solo la base. */
export const LOCAL_ACCOUNT_DELETION: AccountDeletionConfig = { authInSupabase: false, deleteAuthUser: null };

/**
 * La persona elimina su cuenta desde la app (lo exigen Apple y Google; SPEC, backlog 1.7):
 * - Se borran el usuario, el perfil (nombre y teléfono) y las direcciones guardadas.
 * - Los pedidos quedan para el comercio y la contabilidad, sin datos personales ni vínculo con el usuario.
 *   Lo mismo los repartos de esos pedidos.
 * - Las calificaciones siguen en el promedio, sin comentario. Los avisos y emails pendientes se descartan.
 * - Al final se borra el acceso en Supabase Auth. Si eso falla, la base ya quedó limpia y se puede
 *   reintentar: con el token todavía vigente, el usuario se vuelve a crear vacío y se borra de nuevo.
 *
 * Desde la app del repartidor (`app: "courier"`, ADR 0078) además se borra su perfil. La misma cuenta
 * puede ser de cliente y de repartidor: ahí se borran las dos partes.
 *
 * No se puede con un pedido o un envío en curso, ni si la cuenta es de un comercio o del admin: esas
 * se dan de baja con soporte. Desde la app del cliente tampoco si es repartidor: lo hace en la suya,
 * que explica qué pasa con sus envíos.
 */
export async function deleteAccount(db: Db, auth: AuthContext, actor: Actor, config: AccountDeletionConfig, app: "customer" | "courier"): Promise<void> {
  if (config.authInSupabase && !config.deleteAuthUser) {
    throw new AppError(503, ErrorCode.INTERNAL, "Eliminar la cuenta no está disponible en este momento. Escribinos y la damos de baja.", {
      reason: "ACCOUNT_DELETION_UNAVAILABLE",
    });
  }
  if (auth.platformRole || (await hasMerchantMembership(db, auth.userId))) {
    throw conflict("Esta cuenta es de un comercio o del equipo de Voyya: la damos de baja por soporte.", { reason: "ACCOUNT_HAS_ROLES" });
  }
  if (app === "customer" && (await hasCourierProfile(db, auth.userId))) {
    throw conflict("Con esta cuenta también repartís: eliminala desde la app Voyya Repartidor, en Perfil.", { reason: "ACCOUNT_HAS_ROLES" });
  }

  await db.transaction(async (tx) => {
    // Dentro de la transacción: un pedido que entre justo ahora no queda a medio anonimizar.
    if ((await countActiveCustomerOrders(tx, auth.userId)) > 0) {
      throw conflict("Tenés un pedido en curso. Cuando termine, vas a poder eliminar tu cuenta.", { reason: "ACTIVE_ORDERS" });
    }
    const courierId = app === "courier" ? await anonymizeCourier(tx, auth.userId) : null;
    if (courierId) {
      await forgetCourierPushTokens(tx, courierId);
      await deleteCourierChats(tx, courierId);
      await clearCourierComments(tx, courierId);
    }
    const orderIds = await anonymizeCustomerOrders(tx, auth.userId);
    await anonymizeDeliveriesForOrders(tx, orderIds, { name: DELETED_CUSTOMER_NAME, address: DELETED_ADDRESS });
    await forgetCustomerPushTokens(tx, orderIds);
    await deleteChatsForOrders(tx, orderIds);
    await dropPendingCustomerEmails(tx, auth.userId);
    await clearCustomerComments(tx, auth.userId);
    // El perfil y las direcciones se van en cascada con el usuario.
    await tx.delete(users).where(eq(users.id, auth.userId));
    // Sin datos personales: solo que pasó y cuántos pedidos se anonimizaron.
    await recordAudit(tx, actor, {
      action: `${app}.account_deleted`,
      entityType: "user",
      entityId: auth.userId,
      after: { anonymizedOrders: orderIds.length },
    });
  });

  if (config.deleteAuthUser) {
    try {
      await config.deleteAuthUser(auth.userId);
    } catch {
      throw new AppError(503, ErrorCode.INTERNAL, "Borramos tus datos, pero no pudimos cerrar tu acceso. Probá de nuevo en un rato.", {
        reason: "AUTH_DELETE_FAILED",
      });
    }
  }
}
