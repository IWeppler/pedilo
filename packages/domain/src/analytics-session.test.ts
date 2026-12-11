import { describe, expect, it, vi } from "vitest";
import { AnalyticsSession, type AnalyticsDriver } from "./analytics-session";

function setup(overrides: Partial<AnalyticsDriver> = {}) {
  const driver = { optIn: vi.fn(), optOut: vi.fn(), identify: vi.fn(), reset: vi.fn(), capture: vi.fn(), ...overrides };
  return { driver, session: new AnalyticsSession(driver, "customer") };
}

describe("analytics consent and account isolation", () => {
  it("drops startup events until the account preference is loaded", async () => {
    const { session, driver } = setup();
    session.track("application_opened", { platform: "ios" });
    expect(driver.capture).not.toHaveBeenCalled();
    session.setContext({ city_slug: "tostado" });
    await session.configure("account-a", false);
    session.track("application_opened", { platform: "ios" });
    expect(driver.identify).toHaveBeenCalledWith("account-a");
    expect(driver.capture).toHaveBeenCalledWith("application_opened", { platform: "ios", app: "customer", city_slug: "tostado", $geoip_disable: true });
  });

  it("opt-out and logout block capture synchronously, before the SDK finishes", async () => {
    const { session, driver } = setup();
    await session.configure("account-a", false);
    const disabled = session.configure("account-a", true);
    session.track("screen_viewed", { screen: "cart" });
    await disabled;
    await session.configure("account-a", false);
    const signedOut = session.configure(null, true);
    session.track("screen_viewed", { screen: "login" });
    await signedOut;
    expect(driver.capture).not.toHaveBeenCalled();
  });

  it("an in-flight opt-in cannot re-enable a signed-out or opted-out account", async () => {
    let finish!: () => void;
    const { session, driver } = setup({ optIn: () => new Promise<void>((resolve) => { finish = resolve; }) });
    const enabling = session.configure("account-a", false);
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    const disabling = session.configure("account-b", true);
    finish();
    await enabling;
    await disabling;
    session.track("screen_viewed", { screen: "index" });
    expect(driver.identify).not.toHaveBeenCalled();
    expect(driver.capture).not.toHaveBeenCalled();
  });

  it("resets the SDK between accounts and not for repeated identity refreshes", async () => {
    const { session, driver } = setup();
    const ready = vi.fn();
    session.subscribe(ready);
    await session.configure("account-a", false);
    await session.configure("account-a", false);
    await session.configure("account-b", false);
    expect(driver.reset).toHaveBeenCalledTimes(2);
    expect(ready).toHaveBeenCalledTimes(2);
    expect(driver.identify).toHaveBeenLastCalledWith("account-b");
  });

  it("SDK errors and missing configuration never break the app", async () => {
    const { session } = setup({ optIn: () => { throw new Error("offline"); } });
    await expect(session.configure("account-a", false)).resolves.toBeUndefined();
    expect(() => session.track("screen_viewed", { screen: "index" })).not.toThrow();
    await expect(new AnalyticsSession(null, "courier").configure("account-a", false)).resolves.toBeUndefined();
  });

  it("ignores a preference response that arrives after logout or after switching accounts", async () => {
    const { session, driver } = setup();
    await session.configure("account-a", false);
    await session.configure(null, true);
    await session.updateOptOut("account-a", false);
    session.track("screen_viewed", { screen: "index" });
    await session.configure("account-b", true);
    await session.updateOptOut("account-a", false);
    session.track("screen_viewed", { screen: "index" });
    expect(driver.capture).not.toHaveBeenCalled();
    expect(driver.identify).toHaveBeenCalledTimes(1);
  });
});
