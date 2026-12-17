# Ilustraciones de Voyya

Sistema propio de ilustraciones de la marca: estilo plano, pastel, sin contornos, con volumen
por planos de color. Este paquete guarda las fuentes, los masters y los archivos de producción,
y los scripts para sumar nuevas con las mismas reglas.

```
source/    hojas originales tal cual llegaron (fuente de verdad, no se editan)
masters/   una ilustración por archivo, PNG transparente a resolución original
dist/      producción: WebP 256×256 normalizados (esto es lo que usan las apps)
manifest.json, index.ts   generados por el build
```

## Reglas

| Regla | Valor |
| --- | --- |
| Lienzo | 256 × 256 px, cuadrado |
| Fondo | transparente |
| Aire interno | 10 % por lado: el cuerpo del dibujo entra en 204,8 × 204,8 px |
| Adornos | vapor, destellos y otras piezas sueltas chicas pueden entrar en ese aire, hasta 4 px del borde |
| Peso visual | igual en todas, no la misma caja: se iguala la superficie pintada (ver abajo) |
| Texto | nunca dentro de la imagen |
| Paleta | la compartida de abajo |
| Tamaño en pantalla | entre 40 y 64 dp |
| Formato | WebP calidad 90, alfa sin pérdida (10 a 16 KB cada una) |

**Cómo se iguala el peso visual.** Una ilustración ancha y baja (la torta) y una alta y angosta
(el helado) no pueden llenar la misma caja sin que una se vea más pesada. El build escala cada una
para que cubra la misma superficie pintada, la mediana de lo que alcanzan todas llenando el área útil.
Las que con esa superficie se saldrían del área útil quedan al tope y algo más livianas.
`npm run check -w @pedilo/illustrations` muestra la escala, cuánto del área útil ocupa y la
superficie de cada una. Hoy la cafetería queda más liviana (38 % contra ~62 %) por el vapor alto.

**Por qué WebP y no SVG, por ahora.** Las fuentes son raster. Un SVG sacado de un raster es un
calco: muchos trazados, bordes imprecisos y no se puede editar bien. El SVG vale la pena cuando
las ilustraciones se redibujen en vector (Figma o Illustrator). Ese master vectorial iría en
`masters/<nombre>.svg` y se exportaría a WebP con este mismo build.

## Paleta

Sacada de las nueve primeras. Toda ilustración nueva usa estos colores (y sus mezclas suaves).

| Token | Hex | Uso típico |
| --- | --- | --- |
| crema | `#FDECD7` | base cálida, cajas, tazas, papel |
| crema-clara | `#FAD8BA` | luces, planos de frente |
| blanco-calido | `#FEFDFC` | brillos, rellenos claros |
| coral | `#F4664B` | acento principal: tapas, toldos, frutillas |
| salmon | `#FA8668` | coral en sombra, bolsas |
| durazno | `#FAC486` | caras de cajas, masas |
| mostaza | `#FCAC4A` | pan, jugo, destellos |
| naranja | `#F1912D` | sombras de pan y frutas |
| caramelo | `#D78347` | cestas, madera |
| chocolate | `#A35838` | cola, bizcochuelo, café |
| cielo | `#98B8DC` | botellas, latas, papel impreso |
| azul | `#77A5D4` | cajas, sombra del cielo |
| lavanda | `#ADA4C5` | blíster, potes, caras en sombra |
| lavanda-clara | `#D8CCDB` | platos, bases |
| rosa | `#FEA9A2` | helado, golosinas |
| verde | `#4B9865` | hojas, cruz de farmacia |

## Catálogo

| Nombre | Qué muestra | Rubro o categoría sugeridos |
| --- | --- | --- |
| `almacen` | caja con verduras, bolsa y botella | Supermercados, Almacén y supermercado |
| `bebidas` | gaseosa, lata y jugo | Bebidas |
| `kiosco` | papas, diario, caramelo y chicle | Kioscos, Kiosco |
| `farmacia` | frasco, caja, blíster y cápsula | (todavía no hay rubro) |
| `cafeteria` | taza, medialuna y grano de café | Dulces y cafetería |
| `panaderia` | cesta con pan, baguette y espiga | Dulces y cafetería |
| `heladeria` | pote con tres bochas y barquillo | Dulces y cafetería |
| `pasteleria` | porción de torta con frutilla | Dulces y cafetería |
| `emprendedores` | puesto de feria con frascos y cartel | Emprendedores, Emprendimientos |

Faltan para cubrir los rubros que existen hoy: **Gastronomía / Comidas** (por ejemplo pizza o
hamburguesa) y **Electrónica**.

## Sumar ilustraciones

> **Cada build de Android tiene que subir el número de versión** (`autoIncrement` en `eas.json`, también en
> `preview`). Android guarda cada dibujo con un número interno que se corre al sumar o sacar ilustraciones; si la
> versión no cambia, quien instala encima ve los dibujos viejos cruzados (pasó el 17/12/2026).

1. **Generarlas o dibujarlas con el mismo estilo.** Lo más fácil es pedirlas en hoja (grilla) sobre fondo
   blanco liso, con esta hoja de referencia adjunta: plano, pastel, sin contornos ni sombras proyectadas,
   sin texto, objetos agrupados en composición compacta, separados entre sí en la grilla.
2. **Guardar la hoja** en `source/hoja-NN-<tema>.png`.
3. **Recortar** (nombres en orden de lectura, en minúscula y sin tildes):
   ```
   npm run slice -w @pedilo/illustrations -- source/hoja-02-comidas.png 2x2 pizza,hamburguesa,sushi,empanadas
   ```
   Saca el fondo blanco desde los bordes (los cremas interiores se conservan), limpia el halo del
   borde y deja `masters/<nombre>.png`. Una ilustración suelta también puede ir directo a `masters/`
   si ya viene con fondo transparente.
4. **Armar:** `npm run build -w @pedilo/illustrations`. Rehace todos los WebP con el peso
   recalculado (por eso una nueva puede mover levemente el tamaño de las demás), `manifest.json`
   e `index.ts`.
5. **Revisar:** en `check`, ninguna con advertencia de agrandado y la superficie parecida a la del resto.

## Uso en las apps móviles

```tsx
import { Image } from "expo-image";
import { illustrations } from "@pedilo/illustrations";

<Image source={illustrations.heladeria} style={{ width: 56, height: 56 }} contentFit="contain" />
```

Para usarlo en una app, sumar `"@pedilo/illustrations": "*"` a sus dependencias. En la web
(Next) se importan los archivos de `dist/` como imagen estática.
