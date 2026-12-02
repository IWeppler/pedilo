# 0043 — Comprobante de transferencia del cliente

- **Estado:** Aceptada
- **Fecha:** 2026-12-02

## Contexto
ADR 0011 dejó la transferencia con confirmación manual del comercio y pospuso el comprobante opcional que pide la SPEC (§8.3: «comprobante opcional, verificación por el comercio y conciliación; nunca se marca cobrado automáticamente»). En la práctica, el cliente transfiere desde la app del banco o de la billetera y el comercio tiene que encontrar ese pago entre otros: una captura con el monto, la hora y el nombre lo ayuda.

## Opciones consideradas
- **Una imagen por pedido** vs **varias**. Una, reemplazable: alcanza para una transferencia y no hay que manejar listas.
- **Imagen** vs **también PDF**. Solo imagen: algunos bancos comparten el comprobante en PDF, pero el bucket acepta solo WebP y el reprocesado (sin metadatos) es el mismo de ADR 0017. El cliente puede hacer una captura.
- **Bucket público con ruta no adivinable** vs **bucket privado con URL firmada**. Público con ruta aleatoria larga, igual que las fotos de reclamos. Un bucket privado necesita URLs firmadas que vencen y otro camino en el disco local. Se puede pasar a privado sin cambiar la API (el DTO ya expone una URL).
- **Que el comprobante marque el pago** vs **que solo informe**. Solo informa: un comprobante se puede falsificar.

## Decisión
- Columnas `transfer_receipt_path` y `transfer_receipt_at` en `orders` (migración 0035).
- `PUT /v1/public/orders/{orderId}/transfer-receipt` con el token de seguimiento, `multipart/form-data` en el campo `file`. Solo en pedidos por transferencia (409 `NOT_A_TRANSFER`) y mientras el pago siga `PENDING` (409 `PAYMENT_NOT_PENDING` si el comercio ya confirmó). Vale también con el pedido rechazado o cancelado: el cliente pudo haber transferido y el comercio tiene que devolverlo (ADR 0011).
- Se procesa como tipo `receipt`: hasta 1200 × 3000 (capturas largas), WebP, sin metadatos. La ruta es `merchants/{id}/receipt-{32 hex}-{12 hex}.webp`. Subir otro reemplaza al anterior y borra el archivo viejo.
- El pedido trae `transferReceipt: { url, uploadedAt } | null` para el cliente y el comercio. El estado del pago no cambia.
- **App**: en la tarjeta «Transferencia» del pedido, «Subir comprobante» / «Cambiar comprobante» con miniatura.
- **Panel**: miniatura que abre la imagen junto a «Me llegó la transferencia», con el aviso de que no prueba el pago.

## Consecuencias
- Quien tenga la URL puede ver el comprobante (nombre y datos bancarios). La ruta tiene 176 bits de azar y solo la ven el cliente y el comercio.
- Al eliminar la cuenta del cliente (ADR 0036) el comprobante queda: es un registro del pago para el comercio, como el resto del pedido.
- No hay aviso push al comercio cuando llega el comprobante: lo ve en el tablero, que se refresca cada 10 s.
- Pendiente: PDF, bucket privado con URLs firmadas y conciliación.
