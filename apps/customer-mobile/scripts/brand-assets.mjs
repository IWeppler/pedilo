#!/usr/bin/env node
/**
 * Genera el ícono, el ícono adaptativo de Android, la pantalla de inicio y el favicon de la app.
 *
 *   node scripts/brand-assets.mjs
 *
 * - iOS y favicon: la ilustración elegida (assets/brand/voyya-icon-source.png), recortada a 1024.
 * - Android (capas), monocromo y pantalla de inicio: la misma flecha redibujada en vector a partir
 *   de assets/brand/mark.json, para tener la flecha sola sobre transparente (ADR 0074).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const m = JSON.parse(readFileSync(join(ROOT, "assets/brand/mark.json"), "utf8"));
const c = m.colors;
const { left: L, notch: N, right: R, tip: T, round } = m.arrow;
const pt = ([x, y]) => `${x} ${y}`;
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

const defs = `<defs>
  <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="${c.bgLight}"/><stop offset="0.45" stop-color="${c.bg}"/><stop offset="1" stop-color="${c.bgDeep}"/>
  </linearGradient>
  <linearGradient id="lit" gradientUnits="userSpaceOnUse" x1="${L[0]}" y1="${L[1]}" x2="${T[0]}" y2="${T[1]}">
    <stop offset="0" stop-color="${c.litA}"/><stop offset="1" stop-color="${c.litB}"/>
  </linearGradient>
  <linearGradient id="shade" gradientUnits="userSpaceOnUse" x1="${R[0]}" y1="${R[1]}" x2="${T[0]}" y2="${T[1]}">
    <stop offset="0" stop-color="${c.shadeA}"/><stop offset="1" stop-color="${c.shadeB}"/>
  </linearGradient>
  <clipPath id="litHalf"><path d="M-100 -100 L${N[0]} -100 L${pt(N)} L${pt(lerp(N, T, 2.2))} L-100 1200 Z"/></clipPath>
  <filter id="shadow" x="-40%" y="-40%" width="180%" height="190%">
    <feGaussianBlur in="SourceAlpha" stdDeviation="26"/><feOffset dx="14" dy="34" result="b"/>
    <feFlood flood-color="#001a1f" flood-opacity="0.6"/><feComposite in2="b" operator="in"/>
    <feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge>
  </filter>
  <filter id="soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="5"/></filter>
</defs>`;

const shape = (paint) =>
  `<path d="M${[L, N, R, T].map(pt).join(" L")} Z" fill="${paint}" stroke="${paint}" stroke-width="${round}" stroke-linejoin="round"/>`;
/** Flecha con volumen: cara en sombra entera, cara iluminada recortada encima, y el canto con luz. */
const arrow = (flat) =>
  flat
    ? shape(flat)
    : `<g filter="url(#shadow)">${shape("url(#shade)")}<g clip-path="url(#litHalf)">${shape("url(#lit)")}</g>` +
      `<path d="M${pt(lerp(L, T, 0.04))} L${pt(lerp(L, T, 0.78))}" transform="translate(-14 -10)" stroke="${c.rim}" stroke-opacity="0.75" stroke-width="9" stroke-linecap="round" filter="url(#soft)"/>` +
      `<path d="M${pt(lerp(L, N, 0.05))} L${pt(lerp(L, N, 0.7))}" transform="translate(-4 -18)" stroke="${c.rim}" stroke-opacity="0.5" stroke-width="7" stroke-linecap="round" filter="url(#soft)"/></g>`;

/** Manzanas del mapa: una grilla inclinada, apenas más clara que el fondo. */
const streets = `<g transform="rotate(24 512 512) skewX(-28)" stroke="#1fb3a6" stroke-opacity="0.07" stroke-width="26" fill="none">${[
  ...[-600, -300, 0, 300, 600, 900, 1200].map((x) => `<path d="M${x} -400 V1500"/>`),
  ...[-200, 80, 360, 640, 920, 1200].map((y) => `<path d="M-900 ${y} H1900"/>`),
].join("")}</g>`;
const background = `<rect width="1024" height="1024" fill="url(#bg)"/>${streets}`;
const svg = (viewBox, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" role="img"><title>Voyya</title>${defs}${body}</svg>\n`;
const full = "0 0 1024 1024";
const crop = m.splashViewBox.join(" ");
/** Ícono adaptativo: la flecha achicada al círculo seguro (66 de 108 dp). */
const safe = (body) => `<g transform="translate(512 512) scale(0.66) translate(-486 -510)">${body}</g>`;

writeFileSync(join(ROOT, "assets/brand/voyya-icon.svg"), svg(full, background + arrow()));
writeFileSync(join(ROOT, "assets/brand/voyya-mark.svg"), svg(crop, arrow()));

const out = (file, size) => (img) => img.toFile(join(ROOT, file)).then(() => console.log(`${file} ${size}px`));
const fromSvg = (content, size, file) => out(file, size)(sharp(Buffer.from(content), { density: 300 }).resize(size, size).png());
const source = join(ROOT, "assets/brand/voyya-icon-source.png");
const fromSource = (size, file) => out(file, size)(sharp(source).resize(size, size, { kernel: "lanczos3" }).removeAlpha().png());

await Promise.all([
  fromSource(1024, "assets/images/icon.png"), // iOS: sin transparencia
  fromSource(48, "assets/images/favicon.png"),
  fromSvg(svg(full, safe(arrow())), 512, "assets/images/android-icon-foreground.png"),
  fromSvg(svg(full, background), 512, "assets/images/android-icon-background.png"),
  fromSvg(svg(full, safe(arrow("#fff"))), 432, "assets/images/android-icon-monochrome.png"),
  fromSvg(svg(crop, arrow()), 512, "assets/images/splash-icon.png"),
]);
