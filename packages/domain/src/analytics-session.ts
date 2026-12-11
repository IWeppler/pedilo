import type { AnalyticsContext, AnalyticsEventName, AnalyticsEvents } from "./analytics";

/** SDK-independent consent gate. No buffering before a verified account preference is known. */
export interface AnalyticsDriver {
  optIn(): void | Promise<unknown>;
  optOut(): void | Promise<unknown>;
  identify(id: string): void;
  reset(): void;
  capture(event: string, properties: Record<string, string | number | boolean | null>): void;
}

export class AnalyticsSession {
  private enabled = false;
  private revision = 0;
  private userId: string | null = null;
  private desiredId: string | null = null;
  private desiredOptOut = true;
  private pending = Promise.resolve();
  private context: AnalyticsContext;
  private listeners = new Set<() => void>();

  constructor(private driver: AnalyticsDriver | null, app: AnalyticsContext["app"]) {
    this.context = { app };
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  setContext(context: Omit<AnalyticsContext, "app">): void {
    this.context = { app: this.context.app, ...context };
  }

  /** A response from the previous account must never change the current account's consent. */
  updateOptOut(userId: string | null, optOut: boolean): Promise<void> {
    if (!userId || userId !== this.desiredId) return Promise.resolve();
    return this.configure(userId, optOut);
  }

  /** Disables capture synchronously, serializes SDK writes, and ignores superseded logins. */
  configure(userId: string | null, optOut: boolean): Promise<void> {
    if (this.desiredId === userId && this.desiredOptOut === optOut) return this.pending;
    this.desiredId = userId;
    this.desiredOptOut = optOut;
    this.enabled = false;
    const revision = ++this.revision;
    this.pending = this.pending.then(async () => {
      const driver = this.driver;
      if (!driver || revision !== this.revision) return;
      await driver.optOut();
      if (revision !== this.revision) return;
      if (this.userId !== userId) driver.reset();
      this.userId = userId;
      if (!userId || optOut) return;
      await driver.optIn();
      if (revision !== this.revision) return;
      driver.identify(userId);
      this.enabled = true;
      for (const listener of this.listeners) listener();
    }).catch(() => { this.enabled = false; this.desiredId = null; this.desiredOptOut = true; });
    return this.pending;
  }

  track<E extends AnalyticsEventName>(event: E, properties: AnalyticsEvents[E]): void {
    if (!this.enabled) return;
    try {
      const values = { ...this.context, ...properties, $geoip_disable: true };
      this.driver?.capture(event, Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)));
    } catch { /* Analytics must never interrupt the application. */ }
  }
}
