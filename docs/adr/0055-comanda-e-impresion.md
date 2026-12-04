# 0055 — Comanda de cocina e impresión en la térmica

- **Estado:** Aceptada
- **Fecha:** 2026-12-03

## Contexto
El panel imprimía un solo ticket, de 80 mm, para la bolsa. Lo abría en una pestaña nueva, había que imprimirlo a mano y después cerrar la pestaña. La cocina no tenía una hoja propia: el ticket tenía precios y letra chica. Muchos locales usan rollos de 58 mm.

## Decisión
- **Dos hojas** en `/ticket/{merchantId}/{orderId}`, elegidas con `?kind=`:
  - **Comanda** (`kitchen`): sin precios. Código, «Envío» o «Retira en el local», hora (o la del programado), nombre del cliente y productos en letra grande. Las opciones y las partes del combo van una por renglón, y las notas entre comillas.
  - **Ticket** (`ticket`) para la bolsa, renovado:
    - el cliente y la dirección más grandes;
    - un producto por bloque, separados con línea punteada, con las opciones una por renglón;
    - la cantidad de productos;
    - el recuadro de cobrar o no cobrar.
  - **Las dos** (`both`) van en una sola impresión, con un corte de página entre ellas.
- **Ancho de 58 u 80 mm** (`?w=`), con 48 mm o 72 mm de área útil, y la letra ajustada a cada rollo. Los fondos negros no siempre salen en la térmica, así que lo que se marca va con borde.
- **Sin pestaña nueva:** el panel carga la hoja en un iframe oculto y la imprime desde ahí. Si el pedido no carga, avisa en vez de imprimir una hoja vacía.
- **Ajustes de cada equipo** (botón «Impresora» en Pedidos): el ancho y qué imprimir al aceptar (nada, la comanda, o comanda y ticket). Se guardan en el navegador y no en la cuenta, porque la impresora está enchufada a esa computadora. Un local con dos equipos puede tener dos impresoras distintas.
- **Impresión al aceptar:** sale con lo elegido. Un programado sale cuando se empieza, no al aceptarlo. Si falla la impresora, el pedido sigue igual y queda el botón de imprimir en la tarjeta.
- **Sin diálogo:** un navegador siempre muestra el cuadro de imprimir. Con Chrome abierto con `--kiosk-printing`, imprime directo en la impresora predeterminada. El panel lo explica en los ajustes.

## Consecuencias
- No hay cambios en la API ni en la base.
- No corta el papel ni abre el cajón por ESC/POS: eso necesita un programa en el local. Queda para después, igual que la pantalla de cocina en una tablet.
- Abierta sola, la hoja sigue funcionando con su botón de imprimir.
