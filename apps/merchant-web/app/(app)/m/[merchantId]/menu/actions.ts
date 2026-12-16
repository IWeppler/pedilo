"use server";

import { ApiError, type MasterCatalogItem, type MenuPhotoReading, type ProductBody } from "@pedilo/api-client";
import {
  checkbox,
  CONNECTION_LOST_MESSAGE,
  describeMenuProblems,
  errorToFormState,
  type FormState,
  formValues,
  type ImportRow,
  isConnectionError,
  optionalInt,
  text,
} from "@pedilo/web-utils";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { merchantCall, merchantUpload } from "@/lib/api";

const menuPath = (merchantId: string) => `/m/${merchantId}/menu`;

// --- Fotos (ADR 0017) ---

function fileFrom(formData: FormData): File | null {
  const file = formData.get("file");
  return file instanceof File && file.size > 0 ? file : null;
}

export async function uploadProductImage(merchantId: string, productId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const file = fileFrom(formData);
  if (!file) return { message: "Elegí una imagen." };
  try {
    await merchantUpload(`/v1/merchants/${merchantId}/menu/products/${productId}/image`, file);
  } catch (err) {
    return errorToFormState(err, {});
  }
  revalidatePath(menuPath(merchantId));
  revalidatePath(`${menuPath(merchantId)}/products/${productId}`);
  return { saved: true };
}

export async function removeProductImage(merchantId: string, productId: string): Promise<FormState> {
  try {
    await merchantCall((api) =>
      api.DELETE("/v1/merchants/{merchantId}/menu/products/{productId}/image", { params: { path: { merchantId, productId } } }),
    );
  } catch (err) {
    return errorToFormState(err, {});
  }
  revalidatePath(menuPath(merchantId));
  revalidatePath(`${menuPath(merchantId)}/products/${productId}`);
  return { saved: true };
}

// --- Secciones ---

export async function createSection(merchantId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  try {
    await merchantCall((api) =>
      api.POST("/v1/merchants/{merchantId}/menu/sections", {
        params: { path: { merchantId } },
        body: { name: text(formData, "name"), sortOrder: optionalInt(formData, "sortOrder") },
      }),
    );
  } catch (err) {
    return errorToFormState(err, values);
  }
  revalidatePath(menuPath(merchantId));
  return { saved: true };
}

export async function updateSection(
  merchantId: string,
  sectionId: string,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = formValues(formData);
  try {
    await merchantCall((api) =>
      api.PATCH("/v1/merchants/{merchantId}/menu/sections/{sectionId}", {
        params: { path: { merchantId, sectionId } },
        body: {
          name: text(formData, "name"),
          sortOrder: optionalInt(formData, "sortOrder"),
          active: checkbox(formData, "active"),
        },
      }),
    );
  } catch (err) {
    return errorToFormState(err, values);
  }
  revalidatePath(menuPath(merchantId));
  redirect(menuPath(merchantId));
}

// --- Productos ---

/**
 * El editor manda el producto completo como JSON (lista dinámica de variantes y grupos).
 * La validación real la hace la API con las reglas de @pedilo/domain.
 */
export async function saveProduct(
  merchantId: string,
  productId: string | null,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  let body: ProductBody;
  try {
    body = JSON.parse(String(formData.get("product") ?? "")) as ProductBody;
  } catch {
    return { message: "No se pudo leer el producto." };
  }

  let createdId: string | null = null;
  try {
    if (productId) {
      await merchantCall((api) =>
        api.PUT("/v1/merchants/{merchantId}/menu/products/{productId}", {
          params: { path: { merchantId, productId } },
          body,
        }),
      );
    } else {
      const created = await merchantCall((api) =>
        api.POST("/v1/merchants/{merchantId}/menu/products", { params: { path: { merchantId } }, body }),
      );
      createdId = created.id;
    }
  } catch (err) {
    if (err instanceof ApiError && err.status === 400) {
      const problems = (err.details as { problems?: Array<{ issue: string; path: string }> } | undefined)?.problems;
      if (problems?.length) return { message: describeMenuProblems(problems, body) };
    }
    return errorToFormState(err, {});
  }
  revalidatePath(menuPath(merchantId));

  // Foto elegida al crear (formulario rápido, ADR 0041). Si falla, el producto ya existe: se abre
  // para reintentar la foto ahí.
  // Si no eligió una propia y aceptó la del catálogo (ADR 0042), la API la baja y la guarda.
  const file = fileFrom(formData);
  const catalogBarcode = formData.get("catalogBarcode");
  if (createdId && (file || typeof catalogBarcode === "string")) {
    const productId = createdId;
    try {
      if (file) await merchantUpload(`/v1/merchants/${merchantId}/menu/products/${productId}/image`, file);
      else
        await merchantCall((api) =>
          api.PUT("/v1/merchants/{merchantId}/menu/products/{productId}/image/from-catalog", {
            params: { path: { merchantId, productId } },
            body: { barcode: String(catalogBarcode) },
          }),
        );
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      redirect(`${menuPath(merchantId)}/products/${productId}?photoError=1`);
    }
  }

  if (createdId && formData.get("intent") === "another") {
    // `n` cambia en cada alta: remonta el formulario vacío aunque la ruta sea la misma.
    const next = new URLSearchParams({ created: body.name, n: crypto.randomUUID().slice(0, 8) });
    if (body.sectionId) next.set("sectionId", body.sectionId);
    redirect(`${menuPath(merchantId)}/products/new?${next}`);
  }
  redirect(menuPath(merchantId));
}

// --- Catálogo maestro (ADR 0042) ---

/** Búsqueda en el catálogo de productos desde el alta rápida (por nombre o código). */
export async function searchMasterCatalog(
  merchantId: string,
  q: string,
): Promise<{ items: MasterCatalogItem[] } | { error: string }> {
  const query = q.trim().slice(0, 100);
  if (query.length < 2) return { items: [] };
  try {
    return await merchantCall((api) =>
      api.GET("/v1/merchants/{merchantId}/master-catalog/search", { params: { path: { merchantId }, query: { q: query } } }),
    );
  } catch (err) {
    if (err instanceof ApiError && !err.isUnauthorized) return { error: err.message };
    throw err;
  }
}

// --- Catálogo en tabla (ADR 0040) ---

export type BulkAction = "pause" | "resume" | "archive" | "restore" | "move";

/** Resultado para la tabla (cliente): `null` si salió bien, el mensaje si no. */
type TableResult = { error: string } | null;

async function tableCall(merchantId: string, fn: () => Promise<unknown>): Promise<TableResult> {
  try {
    await fn();
  } catch (err) {
    if (err instanceof ApiError && !err.isUnauthorized && !err.isForbidden) return { error: err.message };
    if (isConnectionError(err)) return { error: CONNECTION_LOST_MESSAGE };
    throw err;
  }
  revalidatePath(menuPath(merchantId));
  return null;
}

export async function bulkProducts(
  merchantId: string,
  productIds: string[],
  action: BulkAction,
  sectionId?: string | null,
): Promise<TableResult> {
  return tableCall(merchantId, () =>
    merchantCall((api) =>
      api.POST("/v1/merchants/{merchantId}/menu/products/bulk", {
        params: { path: { merchantId } },
        body: { productIds, action, ...(action === "move" && { sectionId: sectionId ?? null }) },
      }),
    ),
  );
}

export async function setProductPrice(merchantId: string, productId: string, priceMinor: number): Promise<TableResult> {
  return tableCall(merchantId, () =>
    merchantCall((api) =>
      api.PATCH("/v1/merchants/{merchantId}/menu/products/{productId}/price", {
        params: { path: { merchantId, productId } },
        body: { priceMinor },
      }),
    ),
  );
}

export async function toggleAvailability(merchantId: string, productId: string, available: boolean): Promise<TableResult> {
  return tableCall(merchantId, () =>
    merchantCall((api) =>
      api.PATCH("/v1/merchants/{merchantId}/menu/products/{productId}/availability", {
        params: { path: { merchantId, productId } },
        body: { available },
      }),
    ),
  );
}

/** Duplica y abre la copia para cambiarle nombre, precio o foto. */
export async function duplicateProduct(merchantId: string, productId: string): Promise<TableResult> {
  let copyId: string;
  try {
    const copy = await merchantCall((api) =>
      api.POST("/v1/merchants/{merchantId}/menu/products/{productId}/duplicate", {
        params: { path: { merchantId, productId } },
      }),
    );
    copyId = copy.id;
  } catch (err) {
    if (err instanceof ApiError && !err.isUnauthorized && !err.isForbidden) return { error: err.message };
    throw err;
  }
  revalidatePath(menuPath(merchantId));
  redirect(`${menuPath(merchantId)}/products/${copyId}`);
}

// --- Cargar desde la carta (ADR 0075) ---

/** Lee las fotos de la carta (campo `file`, varias). Devuelve las filas para revisar, sin cambiar el menú. */
export async function readMenuPhotos(merchantId: string, formData: FormData, detail: boolean): Promise<MenuPhotoReading | { error: string }> {
  const files = formData.getAll("file").filter((f): f is File => f instanceof File && f.size > 0);
  try {
    return await merchantUpload<MenuPhotoReading>(`/v1/merchants/${merchantId}/menu/photo-import?detail=${detail}`, files, "POST");
  } catch (err) {
    if (err instanceof ApiError && !err.isUnauthorized && !err.isForbidden) return { error: err.message };
    throw err;
  }
}

/** Pone la foto del catálogo maestro a los productos recién cargados. Las que fallan se saltean. */
export async function setCatalogPhotos(merchantId: string, items: Array<{ productId: string; barcode: string }>): Promise<void> {
  await Promise.allSettled(
    items.map(({ productId, barcode }) =>
      merchantCall((api) =>
        api.PUT("/v1/merchants/{merchantId}/menu/products/{productId}/image/from-catalog", {
          params: { path: { merchantId, productId } },
          body: { barcode },
        }),
      ),
    ),
  );
  revalidatePath(menuPath(merchantId));
}

// --- Importar planilla (ADR 0041) ---

export type ImportResult = Awaited<ReturnType<typeof runImport>>;

function runImport(merchantId: string, rows: ImportRow[], dryRun: boolean) {
  return merchantCall((api) =>
    api.POST("/v1/merchants/{merchantId}/menu/import", { params: { path: { merchantId } }, body: { dryRun, rows } }),
  );
}

/** Vista previa (`dryRun`) o importación. Devuelve el plan fila por fila, o el error. */
export async function importCatalog(
  merchantId: string,
  rows: ImportRow[],
  dryRun: boolean,
): Promise<{ result: ImportResult } | { error: string }> {
  try {
    const result = await runImport(merchantId, rows, dryRun);
    if (!dryRun) revalidatePath(menuPath(merchantId));
    return { result };
  } catch (err) {
    if (err instanceof ApiError && !err.isUnauthorized && !err.isForbidden) return { error: err.message };
    throw err;
  }
}
