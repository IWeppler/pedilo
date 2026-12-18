# 0074 — Marca: paleta, ícono y entrada animada

- **Estado:** Aceptada
- **Fecha:** 2026-12-11

## Contexto
La app usaba el ícono y el splash de la plantilla de Expo (azul `#208AEF`). Su paleta, negro con acento tomate, quedaba cerca de PedidosYa (rojo) y Rappi (naranja). En el rubro, el petróleo y el aqua no los usa nadie en Argentina.

## Decisión
- **Paleta**, por el peso que tiene cada color:
  - **Aqua** `#2AD4B4`: color principal. Más claro y más verde que el de Deliveroo. El texto que va encima es petróleo (6,5:1), nunca blanco (1,9:1).
  - **Petróleo** `#003C3B`: texto sobre aqua, fondos oscuros y modo oscuro.
  - **Coral** `#FF592E`: solo avisos, en tamaños grandes.
  - **Menta** `#C4F7F1`: fondos suaves.
  - **Crema** `#F8F7F2`: fondo general.
- **Ícono.** Una flecha de navegación aqua, inclinada, sobre un mapa petróleo. Su muesca forma la V: *voy ya*.
  - Terminación de ícono de sistema: canto biselado con luz, dos caras y sombra apoyada.
  - En iOS se usa la ilustración elegida (`assets/brand/voyya-icon-source.png`).
  - Para Android (en capas), el monocromo y la pantalla de inicio, la misma flecha se redibuja en vector desde `assets/brand/mark.json`.
  - El script `scripts/brand-assets.mjs` genera todos los archivos.
- **Entrada animada.**
  - El splash nativo muestra la flecha sobre petróleo `#02434B`.
  - Ya en la app, `BrandSplash` arranca idéntica: la flecha toma impulso hacia atrás y sale disparada hacia donde apunta, mientras la pantalla se desvanece sobre el catálogo.
  - Dura 0,75 s. Con «reducir movimiento», solo un fundido.

## Consecuencias
- El ícono de iOS pasa a ser `icon.png`; se deja el formato `.icon` de la plantilla.
- Hace falta un build nuevo, porque cambian el ícono y el splash.
- **La interfaz se mantiene sobria**, como Uber Eats con su verde:
  - Los botones principales siguen en tinta oscura.
  - El fondo queda blanco y el modo oscuro, en carbón.
  - El tomate pasa a coral: `#CC3914` en claro, para que el texto se lea (4,8:1), y `#FF6B42` en oscuro, con texto en tinta.
  - El aqua va solo en sellos, «Nuevo» y «Hecho en casa», con texto petróleo.
  - Se aplica solo en la app de clientes (`src/lib/theme.ts`). La del repartidor sigue con la paleta de `@pedilo/ui`.
- **Lo que se ve dice Voyya**, no Pedilo. El login muestra el ícono en lugar del nombre escrito.

## Actualización (17/12/2026): la entrada espera al contenido

La entrada duraba 0,75 s fijos y corría mientras la app cargaba: se trababa y después quedaba un spinner a la vista.

- **Arranque.** La marca queda quieta hasta que el inicio tiene comercios y categorías (`lib/launch.ts`), con un máximo de 6 s; recién ahí sale la flecha. Lo que todavía falte se ve como esqueleto, no como spinner.
- **Pedido confirmado.** Con efectivo o transferencia, la celebración es lo primero que aparece y no se cierra hasta que el seguimiento cargó debajo. Con tarjeta sigue apareciendo cuando el pago se aprueba.

## Actualización 2026-12-18: «On my way»

La entrada ya no es la flecha quieta sobre petróleo liso:

- 0–200 ms: aparecen las calles del fondo del ícono, en un segundo tono del petróleo;
- 200–450 ms: la flecha se acomoda con un leve cambio de escala;
- mientras carga la primera pantalla, el mapa avanza despacio;
- con contenido, la flecha arranca hacia donde apunta (350 ms) y acelera hasta salir (300 ms);
- el mapa se corre en sentido contrario, menos que la flecha, como un fondo lejano;
- fundido de 200 ms hacia el inicio.

Sin textos, partículas ni destellos. Con «reducir movimiento», solo el fundido. El splash nativo no
cambia: el paso al animado sigue siendo invisible y las calles aparecen recién después.
