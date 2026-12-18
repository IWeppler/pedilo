"use server";

import { ApiError, type OpeningRange } from "@pedilo/api-client";
import {
  checkbox,
  errorToFormState,
  type FormState,
  formValues,
  optionalInt,
  optionalMoney,
  optionalText,
  parsePoint,
  ONBOARDING_ISSUE_LABELS,
  text,
  weekdayLabel,
} from "@pedilo/web-utils";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { merchantCall, merchantUpload } from "@/lib/api";

/** Campo opcional que el usuario puede vaciar: ausente → no se toca; vacío → null. */
function nullableText(formData: FormData, key: string): string | null | undefined {
  return formData.has(key) ? (optionalText(formData, key) ?? null) : undefined;
}

const home = (merchantId: string) => `/m/${merchantId}`;
/** «Local y entregas»: dirección, horarios, cierres, programados y zonas. */
const local = (merchantId: string) => `/m/${merchantId}/local`;

// --- Perfil y envío a revisión ---

export async function updateProfile(merchantId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  try {
    await merchantCall((api) =>
      api.PATCH("/v1/merchants/{merchantId}", {
        params: { path: { merchantId } },
        // Los campos bloqueados (comercio aprobado) llegan deshabilitados y no vienen en el FormData.
        body: {
          displayName: optionalText(formData, "displayName"),
          legalName: optionalText(formData, "legalName"),
          taxId: optionalText(formData, "taxId"),
          categoryId: optionalText(formData, "categoryId"),
          contactPhone: optionalText(formData, "contactPhone"),
          contactEmail: nullableText(formData, "contactEmail"),
        },
      }),
    );
    // El local lleva el nombre del comercio (aparece en los pedidos): se mantiene igual.
    const displayName = optionalText(formData, "displayName");
    if (displayName) await renameLocations(merchantId, displayName);
  } catch (err) {
    return errorToFormState(err, values);
  }
  revalidatePath(home(merchantId));
  redirect(home(merchantId));
}

async function renameLocations(merchantId: string, name: string) {
  const merchant = await merchantCall((api) => api.GET("/v1/merchants/{merchantId}", { params: { path: { merchantId } } }));
  for (const b of merchant.branches.filter((b) => b.name !== name)) {
    await merchantCall((api) =>
      api.PATCH("/v1/merchants/{merchantId}/branches/{branchId}", {
        params: { path: { merchantId, branchId: b.id } },
        body: { name },
      }),
    );
  }
}

export async function submitForReview(merchantId: string): Promise<FormState> {
  try {
    await merchantCall((api) => api.POST("/v1/merchants/{merchantId}/submit", { params: { path: { merchantId } } }));
  } catch (err) {
    if (err instanceof ApiError && err.code === "CONFLICT") {
      const problems = (err.details as { problems?: Array<{ issue: keyof typeof ONBOARDING_ISSUE_LABELS }> })?.problems;
      return { message: problems?.length ? ONBOARDING_ISSUE_LABELS[problems[0]!.issue] : err.message };
    }
    return errorToFormState(err, {});
  }
  revalidatePath(home(merchantId));
  redirect(home(merchantId));
}

// --- Local (por detrás, la única sucursal del comercio) ---

/** Coordenadas escritas a mano que no se entienden: se avisa en vez de guardar sin ellas. */
function coordsError(formData: FormData, values: FormState["values"]): FormState | null {
  if (!formData.has("coords") || parsePoint(text(formData, "coords")) !== undefined) return null;
  return { values, fieldErrors: { coords: "Pegá latitud y longitud separadas por coma, como las copia Google Maps." } };
}

function branchBody(formData: FormData) {
  // El campo solo está en «Local y entregas»; sin él no se toca la ubicación.
  const coords = formData.has("coords") ? parsePoint(text(formData, "coords")) : undefined;
  return {
    ...(coords !== undefined && { lat: coords?.lat ?? null, lng: coords?.lng ?? null }),
    name: text(formData, "name"),
    cityId: text(formData, "cityId"),
    addressLine: text(formData, "addressLine"),
    addressNotes: nullableText(formData, "addressNotes"),
    phone: nullableText(formData, "phone"),
    acceptsPickup: checkbox(formData, "acceptsPickup"),
    acceptsDelivery: checkbox(formData, "acceptsDelivery"),
  };
}

export async function createBranch(merchantId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  const invalid = coordsError(formData, values);
  if (invalid) return invalid;
  try {
    await merchantCall((api) =>
      api.POST("/v1/merchants/{merchantId}/branches", {
        params: { path: { merchantId } },
        body: branchBody(formData),
      }),
    );
  } catch (err) {
    return errorToFormState(err, values);
  }
  revalidatePath(home(merchantId));
  revalidatePath(local(merchantId));
  return { saved: true };
}

export async function updateBranch(
  merchantId: string,
  branchId: string,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = formValues(formData);
  const invalid = coordsError(formData, values);
  if (invalid) return invalid;
  try {
    await merchantCall((api) =>
      api.PATCH("/v1/merchants/{merchantId}/branches/{branchId}", {
        params: { path: { merchantId, branchId } },
        body: { ...branchBody(formData), active: checkbox(formData, "active") },
      }),
    );
  } catch (err) {
    return errorToFormState(err, values);
  }
  revalidatePath(local(merchantId));
  return { saved: true };
}

// --- Pedidos programados (ADR 0011) ---

export async function saveScheduling(
  merchantId: string,
  branchId: string,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = formValues(formData);
  const enabled = checkbox(formData, "enabled");
  const scheduledOnly = enabled && checkbox(formData, "scheduledOnly");
  try {
    await merchantCall((api) =>
      api.PATCH("/v1/merchants/{merchantId}/branches/{branchId}", {
        params: { path: { merchantId, branchId } },
        body: {
          scheduling: enabled
            ? {
                enabled,
                scheduledOnly,
                leadMinutes: optionalInt(formData, "leadMinutes") ?? Number.NaN,
                maxDays: optionalInt(formData, "maxDays") ?? Number.NaN,
                slotCapacity: optionalInt(formData, "slotCapacity") ?? null,
              }
            : { enabled, scheduledOnly: false },
        },
      }),
    );
  } catch (err) {
    return errorToFormState(err, values);
  }
  revalidatePath(local(merchantId));
  return { saved: true };
}

// --- Tiempo de preparación (ADR 0029) ---

export async function savePrepTime(merchantId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  try {
    await merchantCall((api) =>
      api.PATCH("/v1/merchants/{merchantId}", {
        params: { path: { merchantId } },
        // Vacío = sin tiempo cargado (la app deja de mostrarlo).
        body: { prepMinutes: optionalInt(formData, "prepMinutes") ?? null },
      }),
    );
  } catch (err) {
    return errorToFormState(err, values);
  }
  revalidatePath(local(merchantId));
  return { saved: true };
}

// --- Logo y portada (ADR 0017) ---

export async function uploadMerchantImage(merchantId: string, kind: "logo" | "cover", _prev: FormState, formData: FormData): Promise<FormState> {
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { message: "Elegí una imagen." };
  try {
    await merchantUpload(`/v1/merchants/${merchantId}/images/${kind}`, file);
  } catch (err) {
    return errorToFormState(err, {});
  }
  revalidatePath(`${home(merchantId)}/profile`);
  return { saved: true };
}

export async function removeMerchantImage(merchantId: string, kind: "logo" | "cover"): Promise<FormState> {
  try {
    await merchantCall((api) => api.DELETE("/v1/merchants/{merchantId}/images/{kind}", { params: { path: { merchantId, kind } } }));
  } catch (err) {
    return errorToFormState(err, {});
  }
  revalidatePath(`${home(merchantId)}/profile`);
  return { saved: true };
}

// --- Medios de pago (ADR 0011) ---

export async function savePaymentSettings(merchantId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  const acceptsTransfer = checkbox(formData, "acceptsTransfer");
  try {
    await merchantCall((api) =>
      api.PUT("/v1/merchants/{merchantId}/payment-settings", {
        params: { path: { merchantId } },
        body: {
          acceptsCash: checkbox(formData, "acceptsCash"),
          acceptsTransfer,
          transfer: formData.has("holder")
            ? { holder: optionalText(formData, "holder") ?? null, alias: optionalText(formData, "alias") ?? null, cbu: optionalText(formData, "cbu") ?? null }
            : undefined,
        },
      }),
    );
  } catch (err) {
    return errorToFormState(err, values);
  }
  revalidatePath(`${home(merchantId)}/profile`);
  return { saved: true };
}

// --- Cierres excepcionales (ADR 0018) ---

export async function addClosure(merchantId: string, branchId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  try {
    await merchantCall((api) =>
      api.POST("/v1/merchants/{merchantId}/branches/{branchId}/closures", {
        params: { path: { merchantId, branchId } },
        body: { startsOn: text(formData, "startsOn"), endsOn: text(formData, "endsOn"), reason: text(formData, "reason") },
      }),
    );
  } catch (err) {
    return errorToFormState(err, values);
  }
  revalidatePath(local(merchantId));
  return { saved: true };
}

export async function removeClosure(merchantId: string, branchId: string, closureId: string): Promise<FormState> {
  try {
    await merchantCall((api) =>
      api.DELETE("/v1/merchants/{merchantId}/branches/{branchId}/closures/{closureId}", {
        params: { path: { merchantId, branchId, closureId } },
      }),
    );
  } catch (err) {
    return errorToFormState(err, {});
  }
  revalidatePath(local(merchantId));
  return { saved: true };
}

// --- Horarios ---

const SCHEDULE_ERRORS: Record<string, string> = {
  OVERLAP: "los horarios se superponen",
  EMPTY_RANGE: "abre y cierra a la misma hora",
  INVALID_TIME: "hora inválida",
  INVALID_WEEKDAY: "día inválido",
};

export async function saveHours(
  merchantId: string,
  branchId: string,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  let ranges: OpeningRange[];
  try {
    ranges = JSON.parse(String(formData.get("ranges") ?? "[]")) as OpeningRange[];
  } catch {
    return { message: "No se pudo leer el horario." };
  }
  try {
    await merchantCall((api) =>
      api.PUT("/v1/merchants/{merchantId}/branches/{branchId}/hours", {
        params: { path: { merchantId, branchId } },
        body: { ranges },
      }),
    );
  } catch (err) {
    if (err instanceof ApiError && err.status === 400) {
      const problems = (err.details as { problems?: Array<{ error: string; index: number }> })?.problems ?? [];
      const messages = problems.map((p) => {
        const day = ranges[p.index] ? weekdayLabel(ranges[p.index]!.weekday) : "Horario";
        return `${day}: ${SCHEDULE_ERRORS[p.error] ?? p.error}`;
      });
      return { message: messages.length ? messages.join(". ") + "." : err.message };
    }
    return errorToFormState(err, {});
  }
  revalidatePath(local(merchantId));
  return { saved: true };
}

// --- Zonas de envío ---

function zoneBody(formData: FormData) {
  return {
    name: text(formData, "name"),
    description: nullableText(formData, "description"),
    feeMinor: optionalMoney(formData, "fee") ?? Number.NaN,
    minOrderMinor: optionalMoney(formData, "minOrder") ?? 0,
    maxDistanceM: kmToMeters(text(formData, "radiusKm")),
  };
}

/** Radio de la zona en km («2,5») → metros; vacío = sin radio (ADR 0037). */
function kmToMeters(raw: string): number | null {
  const s = raw.trim().replace(",", ".");
  if (!s) return null;
  const km = Number(s);
  return Number.isFinite(km) ? Math.round(km * 1000) : Number.NaN;
}

/** Los montos llegan en pesos; la API valida enteros en centavos. Errores de monto → campo del form. */
function moneyFieldErrors(state: FormState): FormState {
  const fe = { ...state.fieldErrors };
  if (fe.feeMinor) fe.fee = "Monto inválido";
  if (fe.minOrderMinor) fe.minOrder = "Monto inválido";
  if (fe.maxDistanceM) fe.radiusKm = "Entre 0,1 y 30 km, o vacío";
  return { ...state, fieldErrors: fe };
}

export async function createZone(
  merchantId: string,
  branchId: string,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = formValues(formData);
  try {
    await merchantCall((api) =>
      api.POST("/v1/merchants/{merchantId}/branches/{branchId}/zones", {
        params: { path: { merchantId, branchId } },
        body: zoneBody(formData),
      }),
    );
  } catch (err) {
    return moneyFieldErrors(errorToFormState(err, values));
  }
  revalidatePath(local(merchantId));
  redirect(`${local(merchantId)}#zonas`);
}

export async function updateZone(
  merchantId: string,
  branchId: string,
  zoneId: string,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = formValues(formData);
  try {
    await merchantCall((api) =>
      api.PATCH("/v1/merchants/{merchantId}/branches/{branchId}/zones/{zoneId}", {
        params: { path: { merchantId, branchId, zoneId } },
        body: { ...zoneBody(formData), active: checkbox(formData, "active") },
      }),
    );
  } catch (err) {
    return moneyFieldErrors(errorToFormState(err, values));
  }
  revalidatePath(local(merchantId));
  redirect(`${local(merchantId)}#zonas`);
}

// --- Mercado Pago (ADR 0021) ---

/** Pide la URL de autorización a la API y manda al dueño a Mercado Pago. Vuelve a Perfil. */
export async function connectMercadoPago(merchantId: string): Promise<void> {
  const { url } = await merchantCall((api) =>
    api.POST("/v1/merchants/{merchantId}/mercadopago/connect", { params: { path: { merchantId } } }),
  );
  redirect(url);
}

export async function disconnectMercadoPago(merchantId: string): Promise<void> {
  await merchantCall((api) => api.DELETE("/v1/merchants/{merchantId}/mercadopago", { params: { path: { merchantId } } }));
  revalidatePath(`${home(merchantId)}/profile`);
}

// --- Quién reparte (ADR 0101) ---

export async function setDeliveryCouriers(merchantId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const couriers = text(formData, "couriers");
  if (couriers !== "OWN" && couriers !== "VOYYA" && couriers !== "BOTH") {
    return { fieldErrors: { couriers: "Elegí quién reparte tus pedidos" } };
  }
  try {
    await merchantCall((api) =>
      api.PUT("/v1/merchants/{merchantId}/delivery-couriers", { params: { path: { merchantId } }, body: { couriers } }),
    );
  } catch (err) {
    return errorToFormState(err, formValues(formData));
  }
  revalidatePath(home(merchantId));
  revalidatePath(`${home(merchantId)}/couriers`);
  return { saved: true, message: "Guardado" };
}

// --- Pago de la cuota y los cargos (ADR 0068) ---

/** Pide el link de Mercado Pago por todo lo pendiente y manda al comercio a pagar. */
export async function payDebt(merchantId: string): Promise<void> {
  let url: string;
  try {
    ({ url } = await merchantCall((api) =>
      api.POST("/v1/merchants/{merchantId}/debt/checkout", { params: { path: { merchantId } } }),
    ));
  } catch (err) {
    if (err instanceof ApiError) redirect(`${home(merchantId)}/billing?pago=error`);
    throw err;
  }
  redirect(url);
}

// --- Pausa y demora desde el navbar (ADR 0056) ---

export type AvailabilityChoice = { mode: "OPEN" } | { mode: "PAUSED" } | { mode: "DELAYED"; delayMinutes: 15 | 30 | 45 };

/** Abierto, con demora o pausado. Devuelve el error para mostrar, o null. */
export async function setAvailability(merchantId: string, choice: AvailabilityChoice): Promise<string | null> {
  try {
    await merchantCall((api) =>
      api.PUT("/v1/merchants/{merchantId}/availability", { params: { path: { merchantId } }, body: choice }),
    );
  } catch (err) {
    const state = errorToFormState(err, {});
    return state.message ?? "No se pudo cambiar. Probá de nuevo.";
  }
  revalidatePath(home(merchantId), "layout");
  return null;
}
