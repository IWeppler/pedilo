# 0097 — Qué revisar antes de sumar máquinas

- **Estado:** Aceptada
- **Fecha:** 2026-12-17

## Contexto
La API corre en una sola máquina. Antes de pasar a dos revisamos todo lo que podía quedar inconsistente.

## Revisión
| Punto | Con dos máquinas |
| --- | --- |
| Canal en vivo | Listo: es SSE y los avisos pasan por Postgres (`LISTEN/NOTIFY`), que los entrega a todas (ADR 0059). |
| Caché | Aceptable: cada máquina guarda la suya de 5 a 30 s. Precio, stock y horario se validan siempre en la base al pedir. |
| Límites de uso | Por máquina: con dos, el tope por IP o por cuenta se duplica. Los topes de pedidos por teléfono salen de la base. |
| Sesiones | Listo: tokens firmados, sin estado. Una suspensión tarda hasta 10 s en notarse. |
| Aceptar una oferta | Listo: un solo `UPDATE` condicionado; gana uno. |
| Webhooks de Mercado Pago | Listo: aviso único en la base y pedido bloqueado al aplicar el pago. |
| Tareas programadas | Listo: toman filas con `SKIP LOCKED`, bloquean o se pueden repetir sin efecto. |
| Pedidos duplicados | Listo: clave única por intento. |
| Avisos duplicados | Se reservan 2 minutos. Si la máquina se cae justo después de mandar uno, puede repetirse. |
| Conexiones a la base | Hasta 6 por máquina (5 y la del canal). El pooler admite 15 en total: entran dos máquinas, no tres. |

## Decisión
- **Se corrigieron dos fallas de pagos.** Si dos procesos renovaban a la vez el permiso de Mercado Pago de un comercio, el segundo rechazo lo desconectaba: ahora espera y solo lo desconecta si nadie lo renovó. Y dos devoluciones simultáneas del mismo pago podían pisarse el total: ahora se relee con el pedido bloqueado.
- **Primero, una máquina más grande.** El límite medido es el procesador (ADR 0095) y no agrega ningún problema de consistencia.

## Antes de la segunda máquina
1. Límites de uso compartidos (Redis o Postgres), al menos en el pago con tarjeta.
2. `http_service.concurrency` en `fly.toml`: cada canal en vivo es una conexión abierta y el reparto por defecto apunta a 20 por máquina.
3. Para una tercera, subir el cupo del pooler o bajar `DB_POOL_MAX`.
