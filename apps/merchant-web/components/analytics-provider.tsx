"use client";

import { usePathname } from "next/navigation";
import { createContext, type ReactNode, Suspense, useCallback, useContext, useEffect, useRef, useState } from "react";
import { analyticsSession, initializeAnalytics, merchantScreen, track } from "@/lib/analytics";

type Preference = { userId: string; optOut: boolean };
const UsageContext = createContext<{ preference: Preference | null; save: (share: boolean) => Promise<boolean> } | null>(null);

export function AnalyticsProvider({ children }: { children: ReactNode }) {
  const [preference, setPreference] = useState<Preference | null>(null);
  const revision = useRef(0);
  const saving = useRef(false);

  const startTracking = useCallback((pathname: string) => {
    try { initializeAnalytics(); } catch { void analyticsSession.configure(null, true); return; }
    let cancelled = false;
    const screen = merchantScreen(pathname);
    if (!screen) { setPreference(null); void analyticsSession.configure(null, true); return; }
    analyticsSession.setContext({ merchant_id: screen.merchantId });
    const sync = async () => {
      if (saving.current) return;
      const version = ++revision.current;
      try {
        const response = await fetch("/api/analytics", { cache: "no-store" });
        if (!response.ok) throw new Error("preference unavailable");
        const data = await response.json() as Preference;
        if (cancelled || version !== revision.current) return;
        setPreference(data);
        await analyticsSession.configure(data.userId, data.optOut);
        if (!cancelled && version === revision.current) track("screen_viewed", { screen: screen.screen });
      } catch {
        if (cancelled || version !== revision.current) return;
        setPreference(null);
        void analyticsSession.configure(null, true);
      }
    };
    void sync();
    window.addEventListener("focus", sync);
    const invalidate = () => { revision.current++; };
    return () => { cancelled = true; invalidate(); window.removeEventListener("focus", sync); };
  }, []);

  useEffect(() => analyticsSession.subscribe(() => track("application_opened", { platform: "web" })), []);

  const save = async (share: boolean): Promise<boolean> => {
    if (!preference) return false;
    const version = ++revision.current;
    saving.current = true;
    if (!share) void analyticsSession.updateOptOut(preference.userId, true);
    try {
      const response = await fetch("/api/analytics", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ optOut: !share }) });
      if (!response.ok) throw new Error("preference unavailable");
      const data = await response.json() as Preference;
      if (version !== revision.current || data.userId !== preference.userId) return false;
      setPreference(data);
      await analyticsSession.updateOptOut(data.userId, data.optOut);
      return true;
    } catch {
      if (version === revision.current) void analyticsSession.updateOptOut(preference.userId, preference.optOut);
      return false;
    } finally {
      saving.current = false;
    }
  };
  return (
    <UsageContext.Provider value={{ preference, save }}>
      <Suspense fallback={null}><RouteTracker startTracking={startTracking} /></Suspense>
      {children}
    </UsageContext.Provider>
  );
}

/** Only the tracker waits for the runtime URL. The panel itself can still prerender and stream. */
function RouteTracker({ startTracking }: { startTracking: (path: string) => (() => void) | undefined }) {
  const pathname = usePathname();
  useEffect(() => startTracking(pathname), [pathname, startTracking]);
  return null;
}

export function UsageSharingControl() {
  const usage = useContext(UsageContext);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <div className="border-t px-3 py-2">
      <label className="flex items-center justify-between gap-3">
        <span>Compartir datos de uso</span>
        <input type="checkbox" checked={usage?.preference ? !usage.preference.optOut : false}
          disabled={!usage?.preference || pending}
          onChange={async (event) => {
            const share = event.target.checked;
            setPending(true);
            setFailed(!await usage!.save(share));
            setPending(false);
          }} />
      </label>
      <p className="mt-1 text-xs text-muted-foreground">Nos ayuda a mejorar el panel, sin datos personales.</p>
      {failed && <p role="alert" className="mt-1 text-xs text-destructive">No pudimos guardar. Probá de nuevo.</p>}
    </div>
  );
}
