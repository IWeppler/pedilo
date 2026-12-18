# ADR 0102: Buscar pedidos (y todo lo demás) desde el panel de admin

Estado: aceptado
Fecha: 2026-12-18

## Contexto

Cuando un cliente o un comercio pregunta "¿qué pasó con mi pedido?", el panel de admin no tenía forma de encontrarlo.
La API solo dejaba cancelar un pedido por comercio y código (ADR 0038). Para soporte hace falta ubicarlo con lo que la
persona tenga a mano y ver todo junto: qué pidió, cómo pagó, quién lo lleva y qué le pasó.

## Decisión

- **`GET /admin/orders`** busca con un solo texto:
  - código (por prefijo, con o sin `#`, sin importar mayúsculas);
  - teléfono del cliente (desde 6 dígitos, comparando los últimos 10 como el índice `orders_customer_phone_idx`, así
    `+54 9 3491…` y `3491…` dan lo mismo);
  - nombre del cliente o del comercio.

  Filtra por en curso o terminados. Devuelve los más nuevos primero, de a 50, y pagina con `before`.
- **`GET /admin/orders/:id`** devuelve el pedido entero:
  - con el teléfono del cliente, que en el panel del comercio se oculta (ADR 0077);
  - la comisión;
  - la ciudad;
  - el reparto, sin el PIN (es del cliente y el comercio);
  - los reclamos.
- En el panel, **Pedidos** (en Operación) tiene la lista con filtros y el detalle. El detalle permite cancelar un pedido
  en curso a pedido del comercio (la misma regla del ADR 0038).
- **Ctrl+K** (⌘K en Mac), o el botón "Buscar" del navbar, abre la búsqueda desde cualquier pantalla. Usa
  **`GET /admin/search`**, que con el mismo texto trae hasta 5 de cada uno:
  - pedidos;
  - comercios, por nombre, razón social o teléfono;
  - repartidores, por nombre o teléfono;
  - clientes, por nombre, teléfono o email.

  Además ofrece **"Ir a"** con las secciones del panel que coinciden (por ejemplo, "liq" lleva a Liquidaciones). Vacía,
  muestra los últimos 5 pedidos abiertos en ese navegador. Los nombres se comparan sin mayúsculas ni tildes. No tiene
  animación: se usa muchas veces por día.

## Consecuencias

- Soporte encuentra un pedido en segundos con el dato que le den.
- La búsqueda por nombre compara sin tildes (`translate`) y sin índice. Con el volumen de Tostado alcanza; si crece, se suma un índice
  trigram.
- El admin ve los datos de contacto del cliente: el panel de admin ya es de acceso restringido.
