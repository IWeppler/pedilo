import { and, avg, eq, isNotNull } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";

import type { Db } from "../../db/client";
import { errorResponses, errorResponseSchema, serviceUnavailable } from "../../lib/errors";
import { findActiveCityBySlug } from "../geography/service";
import { branches } from "../merchants/schema";
import { type LatLngPoint, PlacesError, type PlacesProvider } from "./client";

const responses = { ...errorResponses, 503: errorResponseSchema };
/** Token de sesión de Google: hasta 36 caracteres seguros para URL. Lo genera la app por búsqueda. */
const sessionSchema = z.string().regex(/^[A-Za-z0-9_-]{8,36}$/);

const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 500;

/**
 * Autocompletado de direcciones (ADR 0069). Sin proveedor configurado responde 503 y la app deja
 * el campo libre, como antes. Busca cerca de la ciudad: el centro es el promedio de sus sucursales
 * o, si todavía no hay ninguna ubicada, el de la ciudad en el mapa (ADR 0081).
 * No pide sesión (ADR 0072): sin cuenta también se carga la dirección. Lo cuidan el límite por IP
 * y la caché.
 */
export const placesRoutes: FastifyPluginAsyncZod<{ db: Db; places: PlacesProvider | null }> = async (app, { db, places }) => {
  const cache = new Map<string, { at: number; value: unknown }>();
  const cached = async <T>(key: string, load: () => Promise<T>): Promise<T> => {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value as T;
    const value = await load();
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
    cache.set(key, { at: Date.now(), value });
    return value;
  };
  const provider = (): PlacesProvider => {
    if (!places) throw serviceUnavailable("El autocompletado de direcciones no está disponible", { reason: "NOT_CONFIGURED" });
    return places;
  };
  const upstream = <T>(p: Promise<T>): Promise<T> =>
    p.catch((err: unknown) => {
      if (err instanceof PlacesError) {
        app.log.warn({ err }, "autocompletado de direcciones");
        throw serviceUnavailable("No pudimos buscar la dirección. Escribila a mano.", { reason: "UPSTREAM" });
      }
      throw err;
    });
  const cityCenter = (citySlug: string) =>
    cached<LatLngPoint | null>(`center:${citySlug}`, async () => {
      const city = await findActiveCityBySlug(db, citySlug);
      if (!city) return null;
      const cityId = city.id;
      const [row] = await db
        .select({ lat: avg(branches.lat).mapWith(Number), lng: avg(branches.lng).mapWith(Number) })
        .from(branches)
        .where(and(eq(branches.cityId, cityId), eq(branches.active, true), isNotNull(branches.lat)));
      if (row && Number.isFinite(row.lat) && Number.isFinite(row.lng)) return { lat: row.lat, lng: row.lng };
      return provider().locateCity(city.name, city.province);
    });

  app.get(
    "/places/autocomplete",
    {
      config: { rateLimit: { max: 120, timeWindow: "1 minute" } },
      schema: {
        tags: ["geography"],
        summary: "Sugerencias de direcciones mientras se escribe",
        description: "Cerca de la ciudad elegida. 503 sin proveedor configurado o si no responde.",
        querystring: z.object({
          q: z.string().trim().min(3).max(120),
          citySlug: z.string().trim().min(1).max(80).optional().describe("Ciudad elegida en la app"),
          session: sessionSchema,
        }),
        response: {
          200: z.object({
            suggestions: z.array(z.object({ placeId: z.string(), main: z.string(), secondary: z.string().nullable() })),
            center: z.object({ lat: z.number(), lng: z.number() }).nullable().describe("Centro de la ciudad: dónde abrir el mapa si no aparece la dirección"),
          }),
          ...responses,
        },
      },
    },
    async (request) => {
      const places = provider();
      const { q, citySlug, session } = request.query;
      // Sin centro se busca en todo el país: que falle ubicar la ciudad no corta la búsqueda.
      const center = citySlug
        ? await cityCenter(citySlug).catch((err: unknown) => {
            if (!(err instanceof PlacesError)) throw err;
            app.log.warn({ err }, "ubicar la ciudad");
            return null;
          })
        : null;
      const suggestions = await cached(`q:${citySlug ?? ""}:${q.toLowerCase()}`, () => upstream(places.autocomplete(q, { session, center })));
      return { suggestions, center };
    },
  );

  app.get(
    "/places/details",
    {
      config: { rateLimit: { max: 60, timeWindow: "1 minute" } },
      schema: {
        tags: ["geography"],
        summary: "Calle, número y ubicación de una sugerencia",
        description: "Con la misma `session` que la búsqueda. Sin altura, `hasStreetNumber` es false y el cliente la completa.",
        querystring: z.object({ placeId: z.string().min(1).max(400), session: sessionSchema }),
        response: {
          200: z.object({
            line: z.string(),
            hasStreetNumber: z.boolean(),
            precise: z.boolean().describe("El punto es la puerta. Si es false, la app no lo marca y el cliente lo ubica en el mapa"),
            lat: z.number(),
            lng: z.number(),
          }),
          ...responses,
        },
      },
    },
    async (request, reply) => {
      const { placeId, session } = request.query;
      const detail = await cached(`d:${placeId}`, () => upstream(provider().details(placeId, session)));
      if (!detail) return reply.code(404).send({ error: { code: "NOT_FOUND", message: "No encontramos esa dirección" } });
      return detail;
    },
  );
};
