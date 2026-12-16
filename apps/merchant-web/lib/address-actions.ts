"use server";

import { randomUUID } from "node:crypto";

import { ApiError } from "@pedilo/api-client";
import { type MapPoint, pickPlace } from "@pedilo/web-utils";

import { merchantCall } from "./api";

/** `exact`: la puerta. `street`: la calle, sin la altura. `city`: solo el pueblo. */
export interface FoundAddress {
  point: MapPoint;
  kind: "exact" | "street" | "city";
}

/** Dónde abrir el mapa para la dirección escrita (ADR 0081). null si no se pudo ubicar nada. */
export async function findAddress(address: string, citySlug: string, cityName: string): Promise<FoundAddress | null> {
  const session = randomUUID();
  // La API pide 3 letras; sin dirección escrita se busca igual, para obtener el centro de la ciudad.
  const q = (address.trim().length >= 3 ? address.trim() : cityName).slice(0, 120);
  try {
    const { suggestions, center } = await merchantCall((api) =>
      api.GET("/v1/places/autocomplete", { params: { query: { q, citySlug, session } } }),
    );
    const place = address.trim().length >= 3 ? pickPlace(suggestions, cityName) : null;
    if (place) {
      const d = await merchantCall((api) => api.GET("/v1/places/details", { params: { query: { placeId: place.placeId, session } } }));
      return { point: { lat: d.lat, lng: d.lng }, kind: d.precise ? "exact" : "street" };
    }
    return center ? { point: center, kind: "city" } : null;
  } catch (err) {
    if (err instanceof ApiError) return null;
    throw err;
  }
}
