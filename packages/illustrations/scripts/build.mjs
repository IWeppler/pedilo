#!/usr/bin/env node
/**
 * masters/*.png → dist/<nombre>.webp (256×256, transparente) + manifest.json.
 *
 *   node scripts/build.mjs            arma todo
 *   node scripts/build.mjs --check    solo informa medidas, no escribe
 *
 * Reglas (ver README):
 * - Lienzo 256×256, fondo transparente, 10 % de aire por lado: el dibujo entra en 204,8 px.
 * - Mismo peso visual, no misma caja: cada ilustración se escala para cubrir la misma
 *   superficie "entintada" (suma de alfa). El objetivo es la mediana de lo que cada una
 *   alcanza llenando el área útil: las pocas que no llegan (dibujos altos y livianos,
 *   como una taza con vapor) quedan al tope del área útil, y el resto no se achica por ellas.
 * - Lo que cuenta para el 10 % es el cuerpo del dibujo. Los adornos (piezas sueltas chicas:
 *   vapor, destellos) pueden invadir ese aire, hasta BLEED px del borde. El cuerpo va centrado.
 */
import sharp from "sharp";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CANVAS = 256;
const PADDING = 0.1;
const SAFE = CANVAS * (1 - 2 * PADDING); // 204,8
const WEBP_QUALITY = 90;
const BLEED = 4; // margen mínimo para los adornos finos que invaden el aire
const ORNAMENT = 0.04; // pieza suelta con menos de esta parte de la superficie: adorno
const check = process.argv.includes("--check");

const files = readdirSync(join(ROOT, "masters"))
  .filter((f) => f.endsWith(".png"))
  .sort();

const items = [];
for (const file of files) {
  const name = file.replace(/.png$/, "");
  const { data, info } = await sharp(join(ROOT, "masters", file))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const solid = new Uint8Array(w * h);
  let ink = 0;
  for (let p = 0; p < w * h; p++) {
    ink += data[p * 4 + 3] / 255;
    solid[p] = data[p * 4 + 3] >= 128 ? 1 : 0;
  }
  const full = boxOf(solid, w, h);
  const core = boxOf(withoutOrnaments(solid, w, h), w, h) ?? full;
  const fit = maxFit(core, full);
  items.push({ name, file, w, h, ink, core, full, fit });
}

// Objetivo común de superficie: la mediana de lo que cada una alcanza llenando el área útil.
const reach = items.map((it) => it.ink * it.fit * it.fit).sort((a, b) => a - b);
const targetInk = reach[Math.floor((reach.length - 1) / 2)];

mkdirSync(join(ROOT, "dist"), { recursive: true });
const manifest = [];
for (const it of items) {
  const scale = Math.min(it.fit, Math.sqrt(targetInk / it.ink));
  const ink = (it.ink * scale * scale) / (SAFE * SAFE);
  const sw = Math.round(it.w * scale);
  const sh = Math.round(it.h * scale);
  const boxW = it.core.w * scale;
  const boxH = it.core.h * scale;
  // El cuerpo va centrado; si un adorno se saldría del lienzo, se corre lo justo sin sacar el cuerpo del área útil.
  const left = place(it.core.x, it.core.w, it.full.x, it.full.w, scale);
  const top = place(it.core.y, it.core.h, it.full.y, it.full.h, scale);
  const fill = Math.max(boxW, boxH) / SAFE;
  console.log(
    `${it.name.padEnd(16)} escala ${scale.toFixed(3)}  caja ${boxW.toFixed(0)}×${boxH.toFixed(0)}  ` +
      `ocupa ${(fill * 100).toFixed(0)} % del área útil  tinta ${(ink * 100).toFixed(1)} %`,
  );
  if (scale > 1) console.warn(`  ⚠ ${it.name}: el master es chico y se agranda ×${scale.toFixed(2)}; conviene uno de más resolución.`);
  if (check) continue;

  const resized = await sharp(join(ROOT, "masters", it.file))
    .resize(sw, sh, { kernel: "lanczos3" })
    .png()
    .toBuffer();
  const out = join(ROOT, "dist", `${it.name}.webp`);
  await sharp({ create: { width: CANVAS, height: CANVAS, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: resized, left, top }])
    .webp({ quality: WEBP_QUALITY, alphaQuality: 100, effort: 6, smartSubsample: true })
    .toFile(out);
  manifest.push({ name: it.name, file: `dist/${it.name}.webp`, ink: Number(ink.toFixed(3)) });
}

if (!check) {
  writeFileSync(join(ROOT, "manifest.json"), JSON.stringify({ canvas: CANVAS, padding: PADDING, illustrations: manifest }, null, 2) + "\n");
  const key = (name) => (/^[a-z]\w*$/.test(name) ? name : JSON.stringify(name));
  const index = [
    "// Generado por scripts/build.mjs: no editar a mano.",
    "// Para React Native (Metro): cada valor es el asset que acepta <Image source>.",
    "export const illustrations = {",
    ...manifest.map((m) => `  ${key(m.name)}: require("./${m.file}") as number,`),
    "} as const;",
    "",
    "export type IllustrationName = keyof typeof illustrations;",
    "",
  ].join("\n");
  writeFileSync(join(ROOT, "index.ts"), index);
  console.log(`\n${manifest.length} ilustraciones en dist/, manifest.json e index.ts`);
}

/** Caja de los píxeles marcados, o null si no hay ninguno. */
function boxOf(mask, w, h) {
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  return maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/** La máscara sin las piezas sueltas chicas (componentes conexos bajo ORNAMENT del total). */
function withoutOrnaments(mask, w, h) {
  const total = mask.reduce((n, v) => n + v, 0);
  const seen = new Uint8Array(w * h);
  const keep = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) {
    if (!mask[p] || seen[p]) continue;
    const piece = [];
    const stack = [p];
    seen[p] = 1;
    while (stack.length) {
      const q = stack.pop();
      piece.push(q);
      const x = q % w;
      for (const n of [x > 0 ? q - 1 : -1, x < w - 1 ? q + 1 : -1, q - w, q + w]) {
        if (n < 0 || n >= w * h || seen[n] || !mask[n]) continue;
        seen[n] = 1;
        stack.push(n);
      }
    }
    if (piece.length >= total * ORNAMENT) for (const q of piece) keep[q] = 1;
  }
  return keep;
}

/**
 * Rango de posiciones (px del origen del master) en un eje que dejan el cuerpo dentro del
 * área útil y la caja completa dentro del lienzo con BLEED de margen; null si no hay ninguna.
 */
function range(coreStart, coreSize, fullStart, fullSize, scale) {
  const pad = CANVAS * PADDING;
  const min = Math.max(pad - coreStart * scale, BLEED - fullStart * scale);
  const max = Math.min(CANVAS - pad - (coreStart + coreSize) * scale, CANVAS - BLEED - (fullStart + fullSize) * scale);
  return min <= max + 0.5 ? { min, max: Math.max(min, max) } : null;
}

/** La mayor escala que admite una posición válida en los dos ejes. */
function maxFit(core, full) {
  const ok = (s) => range(core.x, core.w, full.x, full.w, s) && range(core.y, core.h, full.y, full.h, s);
  let lo = 0;
  let hi = SAFE / Math.max(core.w, core.h);
  if (ok(hi)) return hi;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (ok(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** Posición en un eje: el cuerpo centrado, corrido lo mínimo para quedar en el rango válido. */
function place(coreStart, coreSize, fullStart, fullSize, scale) {
  const { min, max } = range(coreStart, coreSize, fullStart, fullSize, scale);
  const centered = (CANVAS - coreSize * scale) / 2 - coreStart * scale;
  return Math.round(Math.min(max, Math.max(min, centered)));
}
