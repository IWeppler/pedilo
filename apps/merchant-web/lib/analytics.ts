"use client";

import { AnalyticsSession, type AnalyticsEventName, type AnalyticsEvents } from "@pedilo/domain";
import posthog from "posthog-js";

let initialized = false;
export function initializeAnalytics(): void {
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (initialized || !key) return;
  initialized = true;
  posthog.init(key, {
    api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST ?? "https://us.i.posthog.com",
    opt_out_capturing_by_default: true, autocapture: false, capture_pageview: false,
    capture_pageleave: false, disable_session_recording: true, disable_surveys: true,
    capture_exceptions: false, capture_performance: false, advanced_disable_flags: true,
    persistence: "memory",
    // The SDK otherwise attaches the current URL/referrer even to manual events.
    before_send: (event) => {
      if (!event) return null;
      for (const key of Object.keys(event.properties)) {
        if (/url|referr|pathname|title|host|ip|geoip|\$set/i.test(key) && key !== "$geoip_disable") delete event.properties[key];
      }
      event.properties.$geoip_disable = true;
      return event;
    },
  });
}

export const analyticsSession = new AnalyticsSession(process.env.NEXT_PUBLIC_POSTHOG_KEY ? {
  optIn: () => { posthog.opt_in_capturing({ captureEventName: false }); },
  optOut: () => { posthog.opt_out_capturing(); },
  identify: (id) => { posthog.identify(id); },
  reset: () => { posthog.reset(); },
  capture: (event, properties) => { posthog.capture(event, properties); },
} : null, "merchant");

export function track<E extends AnalyticsEventName>(event: E, properties: AnalyticsEvents[E]): void {
  analyticsSession.track(event, properties);
}

/** Routes are a closed list; never transmit customer ids, product names or query parameters. */
export function merchantScreen(path: string): { screen: string; merchantId: string | null } | null {
  if (path === "/") return { screen: "merchants", merchantId: null };
  if (path === "/onboarding") return { screen: "onboarding", merchantId: null };
  const match = /^\/m\/([0-9a-f-]{36})(?:\/([^/]+))?/.exec(path);
  const sections = ["orders", "menu", "promotions", "banners", "local", "branches", "billing", "couriers", "reports", "ratings", "claims", "store", "profile"];
  if (!match || (match[2] && !sections.includes(match[2]))) return null;
  return { screen: `m/[merchantId]/${match[2] ?? "index"}`, merchantId: match[1]! };
}
