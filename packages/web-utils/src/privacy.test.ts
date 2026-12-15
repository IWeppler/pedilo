import { describe, expect, it } from "vitest";

import { privacyController } from "./privacy";

const env = { PRIVACY_CONTROLLER_NAME: " Ana López ", PRIVACY_CONTACT_EMAIL: "datos@example.com", PRIVACY_CONTROLLER_ADDRESS: "San Martín 1, Tostado" };

describe("responsable de los datos en la política de privacidad", () => {
  it("lee el responsable, el contacto y el domicilio", () => {
    expect(privacyController(env)).toEqual({ name: "Ana López", email: "datos@example.com", address: "San Martín 1, Tostado" });
  });
  it.each(Object.keys(env))("sin %s no hay política para publicar", (key) => {
    expect(privacyController({ ...env, [key]: " " })).toBeNull();
  });
  it("no acepta un email inválido", () => {
    expect(privacyController({ ...env, PRIVACY_CONTACT_EMAIL: "pendiente" })).toBeNull();
  });
});
