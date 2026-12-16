# ADR 0085: Web pública y formularios de interés

Estado: aceptado
Fecha: 2026-12-16

## Contexto

Antes de abrir en Tostado hace falta juntar interesados y saber qué pedirían. Más adelante, un informe para
patrocinadores va a mostrar esa demanda al lado del uso real. No había una página de Voyya para compartir.

## Decisión

- **App nueva `apps/site`**, separada del panel del comercio: inicio, `/comercios` y `/repartidores`, cada una
  con su formulario. Son páginas estáticas.
- **El navegador manda el formulario directo a la API** (`POST /v1/public/interest`). Así el límite por IP
  (20 cada 10 minutos) cuenta a cada persona, y no al servidor de la web. Su origen va en `CORS_ORIGINS`.
- **Tabla `interest_signups`**, aparte de los usuarios y los pedidos: lo declarado no se mezcla con lo real.
  - Una fila por contacto y tipo de formulario. Si alguien lo completa de nuevo, vale lo último.
  - La localidad es texto libre, para saber también en qué otras ciudades lo piden.
  - `?origen=` (o `utm_source`) dice de qué link o QR vino. Vale el primero.
- **Contacto:** un cliente deja celular o email; un comercio o un repartidor, el celular.
- **Novedades y promociones:** casilla aparte, apagada por defecto. Se guarda la fecha en que aceptó.
- **Bots:** un campo oculto. Si viene con algo, la API responde igual y no guarda.
- **Admin, «Interesados»:** totales, lista por tipo y borrado a pedido de la persona. La auditoría registra
  quién borró, sin los datos borrados.

## Consecuencias

- Migración `0070_formularios_de_la_web`. Orden para publicar: migración, API con el origen nuevo en
  `CORS_ORIGINS`, panel del comercio (política de privacidad) y recién ahí la web.
- El celular no se verifica: los totales son interés declarado y pueden incluir datos falsos.
- Los avisos de apertura se mandan a mano desde la lista; no hay envío masivo.
