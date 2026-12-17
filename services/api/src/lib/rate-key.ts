import type { FastifyRequest } from "fastify";

/**
 * A quién se le cuentan los pedidos de un límite. Con datos móviles o el wifi de un local, muchas
 * personas salen por la misma IP: contar por IP las frenaría a todas juntas. Con sesión se cuenta
 * por cuenta; con el token de un pedido, por pedido.
 */
export const perAccount = (request: FastifyRequest): string => request.auth?.userId ?? request.ip;
export const perOrder = (request: FastifyRequest): string => `${request.ip}:${(request.params as { orderId?: string }).orderId}`;
