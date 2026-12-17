/**
 * Achica una foto en el navegador antes de subirla (ADR 0095): Vercel rechaza cuerpos de más de
 * 4,5 MB y con 4G subir 8 MB tarda. La API igual la reprocesa; acá solo se baja el peso.
 */
const MAX_SIDE = 2000;
/** Hasta acá se sube como está. */
const LIGHT_BYTES = 1_000_000;
/** Con margen para el resto del formulario. */
const MAX_BYTES = 4_000_000;

export const PHOTO_TOO_HEAVY = "La foto pesa demasiado. Probá con una de menos de 4 MB, en JPG.";

/** La foto lista para subir, o null si no entra ni achicada. */
export async function shrinkPhoto(file: File): Promise<File | null> {
  if (file.size <= LIGHT_BYTES) return file;
  const original = file.size <= MAX_BYTES ? file : null;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    // Que la API diga qué tiene de malo, si entra.
    return original;
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  // WebP conserva la transparencia de los logos; donde el navegador no sabe guardarlo, JPEG con fondo blanco.
  const webp = file.type === "image/jpeg" ? null : await encode(bitmap, scale, "image/webp");
  const blob = webp?.type === "image/webp" ? webp : await encode(bitmap, scale, "image/jpeg");
  bitmap.close();
  if (!blob || blob.size > MAX_BYTES) return original;
  if (blob.size >= file.size) return file;
  return new File([blob], blob.type === "image/webp" ? "foto.webp" : "foto.jpg", { type: blob.type });
}

function encode(bitmap: ImageBitmap, scale: number, type: "image/webp" | "image/jpeg"): Promise<Blob | null> {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext("2d");
  if (!context) return Promise.resolve(null);
  if (type === "image/jpeg") {
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, type, 0.9));
}
