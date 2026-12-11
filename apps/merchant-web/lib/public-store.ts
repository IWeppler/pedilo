import "server-only";

import { ApiError, createApiClient, unwrap } from "@pedilo/api-client";
import { cache } from "react";
import { connection } from "next/server";

import { API_URL } from "./api";

const publicApi = createApiClient({
  baseUrl: API_URL,
  fetch: (request) => fetch(request, { cache: "no-store" }),
});

/** Read the approved public menu once per request for the page and its share metadata. */
export const getPublicStore = cache(async (slug: string) => {
  await connection();
  try {
    return await unwrap(publicApi.GET("/v1/public/merchants/{slug}", { params: { path: { slug } } }));
  } catch (error) {
    if (error instanceof ApiError && (error.status === 400 || error.status === 404)) return null;
    throw error;
  }
});

