import { describe, expect, it } from "vitest";

import { buildDeliveryNotes, directionsUrl, isRetryableStatus, projectedStatus, queueAfterRejection, splitDeliveryNotes } from "./courier-app";

const NBSP_AMOUNT = "$ 25.000";

describe("indicaciones del envío", () => {
  it("separa lo que hay que hacer de las indicaciones de la dirección", () => {
    const notes = buildDeliveryNotes({ address: "Timbre B · portón verde", paysWithMinor: 5_000_000, totalMinor: 2_500_000, askId: true });
    const parts = splitDeliveryNotes(notes);
    expect(parts.address).toBe("Timbre B · portón verde");
    expect(parts.change?.replace(/\s/g, " ")).toContain(`llevá ${NBSP_AMOUNT} de vuelto`);
    expect(parts.askId).toBe("Tiene productos +18: pedí el DNI al entregar");
  });

  it("sin vuelto ni DNI quedan solo las indicaciones, y sin nada es null", () => {
    expect(buildDeliveryNotes({ address: null, paysWithMinor: 2_500_000, totalMinor: 2_500_000, askId: false })).toBeNull();
    expect(splitDeliveryNotes(null)).toEqual({ address: null, change: null, askId: null });
    expect(splitDeliveryNotes("Casa con rejas")).toEqual({ address: "Casa con rejas", change: null, askId: null });
  });

  it("solo con vuelto", () => {
    const parts = splitDeliveryNotes(buildDeliveryNotes({ address: null, paysWithMinor: 1_000_000, totalMinor: 900_000, askId: false }));
    expect(parts.address).toBeNull();
    expect(parts.change).not.toBeNull();
  });
});

describe("directionsUrl", () => {
  const query = (url: string): Record<string, string> =>
    Object.fromEntries(url.split("?")[1]!.split("&").map((p) => p.split("=").map(decodeURIComponent) as [string, string]));

  it("con el punto exacto va al punto", () => {
    expect(query(directionsUrl({ address: "Belgrano 456", city: "Tostado, Santa Fe", point: { lat: -29.2, lng: -61.7 }, vehicle: "MOTO" }))).toEqual({
      api: "1",
      destination: "-29.2,-61.7",
      travelmode: "driving",
    });
  });

  it("sin punto busca la dirección en su ciudad, no en cualquiera", () => {
    expect(query(directionsUrl({ address: "San Martín 850", city: "Tostado, Santa Fe", point: null, vehicle: "CAR" })).destination).toBe(
      "San Martín 850, Tostado, Santa Fe, Argentina",
    );
    expect(query(directionsUrl({ address: "San Martín 850", city: null, point: null, vehicle: "CAR" })).destination).toBe("San Martín 850, Argentina");
  });

  it("a pie va caminando; en bici elige Google, que no tiene rutas de bici en todos lados", () => {
    const base = { address: "X 1", city: null, point: null };
    expect(query(directionsUrl({ ...base, vehicle: "WALK" })).travelmode).toBe("walking");
    expect(query(directionsUrl({ ...base, vehicle: "BIKE" }))).not.toHaveProperty("travelmode");
  });
});

describe("cola de cambios sin señal", () => {
  const action = (deliveryId: string, to: "PICKED_UP" | "DELIVERED") => ({ deliveryId, to });

  it("el envío sigue desde lo último que marcó, aunque falte mandarlo", () => {
    const queue = [action("a", "PICKED_UP"), action("b", "PICKED_UP"), action("a", "DELIVERED")];
    expect(projectedStatus("ASSIGNED", queue, "a")).toBe("DELIVERED");
    expect(projectedStatus("ASSIGNED", queue, "c")).toBe("ASSIGNED");
  });

  it("si el servidor rechaza un cambio, los siguientes de ese envío ya no valen", () => {
    const queue = [action("a", "PICKED_UP"), action("b", "PICKED_UP"), action("a", "DELIVERED")];
    expect(queueAfterRejection(queue)).toEqual([action("b", "PICKED_UP")]);
    expect(queueAfterRejection([])).toEqual([]);
  });

  it("se reintenta lo que puede andar después; lo que el servidor no acepta, no", () => {
    for (const s of [401, 408, 429, 500, 503]) expect(isRetryableStatus(s)).toBe(true);
    for (const s of [400, 403, 404, 409]) expect(isRetryableStatus(s)).toBe(false);
  });
});
