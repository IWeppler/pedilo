/**
 * Mide cuánto acierta la lectura de cartas (ADR 0075) contra cartas reales.
 *
 *   npm run menu:eval -w @pedilo/api -- C:/ruta/a/las/cartas [--detail]
 *
 * La carpeta tiene una subcarpeta por carta: sus fotos (JPG, PNG o WebP, hasta 6; un PDF se pasa
 * antes a imágenes) y un `esperado.csv` con `Nombre;Precio`. Necesita OPENAI_API_KEY y GASTA
 * crédito: menos de un centavo de dólar por carta, unas 20 veces más con --detail.
 * No usa la base ni toca ningún comercio.
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { createOpenAiMenuReader } from "../modules/menu-photo/openai-reader";
import { toMenuRows } from "../modules/menu-photo/reader";
import { parseExpected, scoreMenu } from "../modules/menu-photo/score";
import { MAX_MENU_IMAGES, prepareImage } from "../modules/menu-photo/service";

const TARGET = 85;
const args = process.argv.slice(2);
const detail = args.includes("--detail");
const dir = args.find((a) => !a.startsWith("--"));
const apiKey = process.env.OPENAI_API_KEY;
if (!dir || !apiKey) {
  console.error(!dir ? "Falta la carpeta con las cartas." : "Falta OPENAI_API_KEY en services/api/.env.");
  process.exit(1);
}

const reader = createOpenAiMenuReader({ apiKey });
const percent = (a: number, b: number) => (b === 0 ? 0 : Math.round((a / b) * 1000) / 10);
const folders = (await readdir(dir, { withFileTypes: true })).filter((f) => f.isDirectory()).map((f) => f.name);
let correct = 0;
let total = 0;
let cost = 0;
let failed = 0;
for (const name of folders.sort()) {
  const started = Date.now();
  try {
    const files = await readdir(join(dir, name));
    const images = files.filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).sort();
    if (images.length === 0 || images.length > MAX_MENU_IMAGES) throw new Error(`tiene ${images.length} fotos (de 1 a ${MAX_MENU_IMAGES})`);
    const expected = parseExpected(await readFile(join(dir, name, "esperado.csv"), "utf8"));
    const prepared = await Promise.all(images.map(async (f) => prepareImage(await readFile(join(dir, name, f)))));
    const reading = await reader.read(prepared, detail);
    const score = scoreMenu(expected, toMenuRows(reading.items));
    correct += score.correct;
    total += score.total;
    cost += reading.usage.costMicros;
    const seconds = Math.round((Date.now() - started) / 1000);
    console.log(`\n${name}: ${score.correct}/${score.total} (${percent(score.correct, score.total)} %), ${seconds} s, US$ ${(reading.usage.costMicros / 1e6).toFixed(4)}`);
    score.wrong.forEach((w) => console.log(`  - ${w}`));
  } catch (err) {
    failed++;
    console.log(`\n${name}: ERROR, no entra en el total. ${(err as Error).message}`);
  }
}
const result = percent(correct, total);
console.log(`\nTotal: ${correct}/${total} filas bien (${result} %) en ${folders.length - failed} cartas, US$ ${(cost / 1e6).toFixed(4)}.`);
if (failed > 0) console.log(`${failed} con error.`);
console.log(result > TARGET ? `Supera el ${TARGET} %: se puede activar.` : `No supera el ${TARGET} %: todavía no activarlo (ver ADR 0075).`);
