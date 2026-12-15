/**
 * Prepara en el navegador las fotos o el PDF de una carta (ADR 0075): cada página pasa a ser un
 * JPEG de hasta 2000 px de lado. Baja el costo de la lectura y lo que pesa la subida.
 */

const MAX_SIDE = 2000;
/** Vercel rechaza cuerpos de más de 4,5 MB: entre todas las fotos no se pasa de esto. */
const MAX_TOTAL_BYTES = 4_000_000;

/** Error para mostrarle al comercio tal cual. */
export class MenuImageError extends Error {}

export const isPdf = (file: File) => file.type === "application/pdf" || /\.pdf$/i.test(file.name);

/** Fotos y PDF → páginas en JPEG de buena calidad, en orden. Falla si superan `maxPages`. */
export async function prepareMenuImages(files: File[], maxPages: number): Promise<File[]> {
  const pages: HTMLCanvasElement[] = [];
  const add = (canvas: HTMLCanvasElement) => {
    if (pages.length >= maxPages) throw new MenuImageError("Son demasiadas páginas para una sola lectura. Subí la carta en partes.");
    pages.push(canvas);
  };
  for (const file of files) {
    if (isPdf(file)) await renderPdf(file, maxPages - pages.length, add);
    else add(await drawImage(file));
  }
  return Promise.all(pages.map(async (canvas) => jpegFile(await toBlob(canvas, 0.92))));
}

/** Las páginas, comprimidas solo si hace falta para que entren en una subida. Se llama una vez, al leer. */
export async function fitForUpload(pages: File[]): Promise<File[]> {
  if (pages.reduce((sum, p) => sum + p.size, 0) <= MAX_TOTAL_BYTES) return pages;
  const budget = Math.floor(MAX_TOTAL_BYTES / pages.length);
  return Promise.all(pages.map(async (page) => (page.size <= budget ? page : jpegFile(await compress(await drawImage(page), budget)))));
}

const jpegFile = (blob: Blob) => new File([blob], "carta.jpg", { type: "image/jpeg" });

async function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
  if (!blob) throw new MenuImageError("El navegador no pudo preparar la foto. Probá con otra.");
  return blob;
}

function newCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width);
  canvas.height = Math.round(height);
  const context = canvas.getContext("2d");
  if (!context) throw new MenuImageError("El navegador no pudo preparar la foto. Probá con otro navegador.");
  // Un PNG transparente en JPEG quedaría con fondo negro.
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, context };
}

async function drawImage(file: File): Promise<HTMLCanvasElement> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new MenuImageError(`No pudimos abrir «${file.name}». Usá una foto JPG, PNG o WebP, o un PDF.`);
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const { canvas, context } = newCanvas(bitmap.width * scale, bitmap.height * scale);
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas;
}

async function renderPdf(file: File, room: number, add: (canvas: HTMLCanvasElement) => void): Promise<void> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > room) {
      throw new MenuImageError(`«${file.name}» tiene ${pdf.numPages} páginas y se pueden leer hasta ${room}. Subí la carta en partes.`);
    }
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: MAX_SIDE / Math.max(size.width, size.height) });
      const { canvas } = newCanvas(viewport.width, viewport.height);
      await page.render({ canvas, viewport }).promise;
      add(canvas);
    }
  } catch (err) {
    if (err instanceof MenuImageError) throw err;
    throw new MenuImageError(`No pudimos abrir «${file.name}». Si tiene contraseña, sacásela, o subí fotos de la carta.`);
  } finally {
    await task.destroy();
  }
}

/** JPEG que entra en `budget`: primero baja la calidad y, si no alcanza, el tamaño. */
async function compress(canvas: HTMLCanvasElement, budget: number): Promise<Blob> {
  let current = canvas;
  for (;;) {
    for (const quality of [0.88, 0.78, 0.68]) {
      const blob = await toBlob(current, quality);
      if (blob.size <= budget) return blob;
    }
    const smaller = newCanvas(current.width * 0.85, current.height * 0.85);
    smaller.context.imageSmoothingQuality = "high";
    smaller.context.drawImage(current, 0, 0, smaller.canvas.width, smaller.canvas.height);
    current = smaller.canvas;
  }
}
