import { describe, expect, it } from "vitest";

import { courierLocationStep } from "./courier-location";

const ready = { granted: true, canAskAgain: true, servicesEnabled: true, backgroundSupported: true };

describe("ubicación del repartidor durante un envío", () => {
  it("con el permiso «mientras se usa la app» comparte también con la pantalla apagada", () => {
    expect(courierLocationStep(ready)).toBe("background");
  });
  it("en Expo Go comparte solo con la app abierta", () => {
    expect(courierLocationStep({ ...ready, backgroundSupported: false })).toBe("foreground");
  });
  it("sin permiso primero explica para qué es, antes del cartel del sistema", () => {
    expect(courierLocationStep({ ...ready, granted: false })).toBe("ask");
  });
  it("si lo rechazó del todo, manda a los ajustes", () => {
    expect(courierLocationStep({ ...ready, granted: false, canAskAgain: false })).toBe("denied");
  });
  it("con el GPS apagado pide prenderlo", () => {
    expect(courierLocationStep({ ...ready, servicesEnabled: false })).toBe("gpsOff");
  });
});
