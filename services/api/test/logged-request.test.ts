import type { FastifyRequest } from "fastify";
import { expect, it } from "vitest";

import { loggedRequest } from "../src/app";

it("los registros no guardan los parámetros de la dirección (traen tokens y direcciones)", () => {
  const request = { method: "GET", url: "/v1/public/orders/1/live?token=secreto", host: "api", ip: "1.1.1.1" } as FastifyRequest;
  expect(loggedRequest(request)).toEqual({ method: "GET", url: "/v1/public/orders/1/live", host: "api", remoteAddress: "1.1.1.1" });
});
