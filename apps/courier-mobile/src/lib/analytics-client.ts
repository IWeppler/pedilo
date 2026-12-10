import { AnalyticsSession, type AnalyticsEventName, type AnalyticsEvents } from "@pedilo/domain";
import { PostHog } from "posthog-react-native";
import { Platform } from "react-native";
import { kv } from "./storage";

const key = process.env.EXPO_PUBLIC_POSTHOG_KEY;
let client: PostHog | null = null;
function getClient(): PostHog {
  if (client) return client;
  client = new PostHog(key!, {
  host: process.env.EXPO_PUBLIC_POSTHOG_HOST ?? "https://us.i.posthog.com",
  defaultOptIn: false, captureAppLifecycleEvents: false, enableSessionReplay: false,
  preloadFeatureFlags: false, disableGeoip: true, flushAt: 20,
  customStorage: { getItem: kv.get, setItem: kv.set },
  });
  client.reset();
  return client;
}
export const session = new AnalyticsSession(key ? {
  optIn: () => getClient().optIn(), optOut: () => client?.optOut(),
  reset: () => client?.reset(), identify: (id) => { client?.identify(id); },
  capture: (event, properties) => { client?.capture(event, properties); },
} : null, "courier");

export function track<E extends AnalyticsEventName>(event: E, properties: AnalyticsEvents[E]): void {
  session.track(event, properties);
}
session.subscribe(() => track("application_opened", { platform: Platform.OS }));
export function stopAnalytics(): void { void session.configure(null, true); }
