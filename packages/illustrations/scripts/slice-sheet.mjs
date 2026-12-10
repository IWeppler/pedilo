#!/usr/bin/env node
/**
 * Recorta una hoja de ilustraciones (grilla sobre fondo blanco liso) en masters
 * individuales con fondo transparente, a la resolución original.
 *
 *   node scripts/slice-sheet.mjs <hoja.png> <filas>x<columnas> <nombre1,nombre2,...>
 *
 * Los nombres van en orden de lectura (izquierda a derecha, arriba a abajo).
 * Salida: masters/<nombre>.png, recortado al contenido con 4 px de aire.
 *
 * Cómo saca el fondo: inunda desde los bordes los píxeles casi blancos (así un
 * crema interior, como la taza o la nata, no se borra) y en el borde del dibujo
 * estima la transparencia contra el color sólido vecino y le quita el blanco
 * mezclado, para que no quede un halo claro sobre fondos oscuros.
 */
import sharp from "sharp";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BG_TOLERANCE = 8; // suma de (255 - canal) por debajo de la cual es fondo
const EDGE_RADIUS = 3;
const MIN_COMPONENT = 40; // manchas sueltas más chicas que esto son ruido
const MARGIN = 4;

const [sheetPath, grid, namesArg] = process.argv.slice(2);
if (!sheetPath || !/^\d+x\d+$/.test(grid ?? "") || !namesArg) {
  console.error("Uso: node scripts/slice-sheet.mjs <hoja.png> <filas>x<columnas> <nombres,separados,por,coma>");
  process.exit(1);
}
const [rows, cols] = grid.split("x").map(Number);
const names = namesArg.split(",").map((n) => n.trim());
if (names.length !== rows * cols) {
  console.error(`Hacen falta ${rows * cols} nombres y llegaron ${names.length}.`);
  process.exit(1);
}

const { data: src, info } = await sharp(sheetPath).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const { width: W, height: H } = info;
const N = W * H;
const dev = new Uint16Array(N);
for (let i = 0; i < N; i++) dev[i] = 765 - src[i * 3] - src[i * 3 + 1] - src[i * 3 + 2];

// 1. Fondo: inundación desde los bordes.
const bg = new Uint8Array(N);
const stack = [];
const pushIf = (p) => {
  if (!bg[p] && dev[p] <= BG_TOLERANCE) {
    bg[p] = 1;
    stack.push(p);
  }
};
for (let x = 0; x < W; x++) (pushIf(x), pushIf((H - 1) * W + x));
for (let y = 0; y < H; y++) (pushIf(y * W), pushIf(y * W + W - 1));
while (stack.length) {
  const p = stack.pop();
  const x = p % W;
  if (x > 0) pushIf(p - 1);
  if (x < W - 1) pushIf(p + 1);
  if (p >= W) pushIf(p - W);
  if (p < N - W) pushIf(p + W);
}

// 2. Distancia (en píxeles, Chebyshev) al fondo, hasta EDGE_RADIUS + 1.
const near = new Uint8Array(N).fill(255);
for (let p = 0; p < N; p++) if (bg[p]) near[p] = 0;
for (let r = 1; r <= EDGE_RADIUS + 1; r++) {
  for (let p = 0; p < N; p++) {
    if (near[p] !== 255) continue;
    const x = p % W;
    const y = (p - x) / W;
    outer: for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        if (near[yy * W + xx] === r - 1) {
          near[p] = r;
          break outer;
        }
      }
  }
}

// 3. Alfa y color sin el blanco mezclado.
const out = Buffer.alloc(N * 4);
for (let p = 0; p < N; p++) {
  if (bg[p]) continue;
  let a = 1;
  if (near[p] <= EDGE_RADIUS) {
    // Color sólido de referencia: el más saturado de la vecindad que ya esté adentro.
    const x = p % W;
    const y = (p - x) / W;
    let ref = dev[p];
    for (let dy = -EDGE_RADIUS; dy <= EDGE_RADIUS; dy++)
      for (let dx = -EDGE_RADIUS; dx <= EDGE_RADIUS; dx++) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        const q = yy * W + xx;
        if (near[q] > near[p] && dev[q] > ref) ref = dev[q];
      }
    a = ref > 0 ? Math.min(1, dev[p] / ref) : 1;
  }
  for (let c = 0; c < 3; c++) {
    const v = src[p * 3 + c];
    out[p * 4 + c] = a > 0.02 ? Math.max(0, Math.min(255, Math.round(255 - (255 - v) / a))) : v;
  }
  out[p * 4 + 3] = Math.round(a * 255);
}

// 4. Componentes conexos → celda de la grilla por su centro.
const label = new Int32Array(N).fill(-1);
const comps = [];
for (let p = 0; p < N; p++) {
  if (out[p * 4 + 3] === 0 || label[p] !== -1) continue;
  const id = comps.length;
  const c = { minX: W, minY: H, maxX: 0, maxY: 0, sx: 0, sy: 0, n: 0, pixels: [] };
  label[p] = id;
  stack.push(p);
  while (stack.length) {
    const q = stack.pop();
    const x = q % W;
    const y = (q - x) / W;
    c.pixels.push(q);
    c.n++;
    c.sx += x;
    c.sy += y;
    if (x < c.minX) c.minX = x;
    if (x > c.maxX) c.maxX = x;
    if (y < c.minY) c.minY = y;
    if (y > c.maxY) c.maxY = y;
    for (const nq of [x > 0 ? q - 1 : -1, x < W - 1 ? q + 1 : -1, q - W, q + W]) {
      if (nq < 0 || nq >= N || label[nq] !== -1 || out[nq * 4 + 3] === 0) continue;
      label[nq] = id;
      stack.push(nq);
    }
  }
  comps.push(c);
}

const cells = Array.from({ length: rows * cols }, () => []);
let dropped = 0;
for (const c of comps) {
  if (c.n < MIN_COMPONENT) {
    for (const q of c.pixels) out[q * 4 + 3] = 0;
    dropped++;
    continue;
  }
  const col = Math.min(cols - 1, Math.floor((c.sx / c.n / W) * cols));
  const row = Math.min(rows - 1, Math.floor((c.sy / c.n / H) * rows));
  cells[row * cols + col].push(c);
}

mkdirSync(join(ROOT, "masters"), { recursive: true });
for (const [i, parts] of cells.entries()) {
  if (!parts.length) throw new Error(`La celda ${i + 1} (${names[i]}) quedó vacía.`);
  const minX = Math.max(0, Math.min(...parts.map((c) => c.minX)) - MARGIN);
  const minY = Math.max(0, Math.min(...parts.map((c) => c.minY)) - MARGIN);
  const maxX = Math.min(W - 1, Math.max(...parts.map((c) => c.maxX)) + MARGIN);
  const maxY = Math.min(H - 1, Math.max(...parts.map((c) => c.maxY)) + MARGIN);
  const w = maxX - minX + 1;
  const h = maxY - minY + 1;
  // Solo los píxeles de los componentes de esta celda (nada de la vecina se cuela).
  const buf = Buffer.alloc(w * h * 4);
  for (const c of parts)
    for (const q of c.pixels) {
      const x = (q % W) - minX;
      const y = Math.floor(q / W) - minY;
      out.copy(buf, (y * w + x) * 4, q * 4, q * 4 + 4);
    }
  const file = join(ROOT, "masters", `${names[i]}.png`);
  await sharp(buf, { raw: { width: w, height: h, channels: 4 } }).png({ compressionLevel: 9 }).toFile(file);
  console.log(`${names[i].padEnd(16)} ${w}×${h}  (${parts.length} piezas)`);
}
if (dropped) console.log(`Descartadas ${dropped} manchas sueltas de menos de ${MIN_COMPONENT} px.`);
