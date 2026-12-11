import { unwrap } from "@pedilo/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSegments } from "expo-router";
import { type ReactNode, useEffect } from "react";
import { AppState, Platform } from "react-native";

import { api, useCities, useMe } from "./api";
import { useAuth } from "./auth";
import { session, track } from "./analytics-client";

const preferenceKey = (id: string | null) => ["usage-preference", "courier", id];

export function useUsageSharing() {
  const { userId, status } = useAuth();
  const queryClient = useQueryClient();
  const preference = useQuery({
    queryKey: preferenceKey(userId), enabled: status === "signedIn",
    queryFn: () => unwrap(api.GET("/v1/me/analytics/{app}", { params: { path: { app: "courier" } } })),
  });
  const save = useMutation({
    mutationFn: (share: boolean) => unwrap(api.PUT("/v1/me/analytics/{app}", { params: { path: { app: "courier" } }, body: { optOut: !share } })),
    onMutate: (share) => { if (!share) void session.updateOptOut(userId, true); },
    onSuccess: (data) => {
      queryClient.setQueryData(preferenceKey(userId), data);
      void session.updateOptOut(userId, data.optOut);
    },
    onError: () => { void session.updateOptOut(userId, preference.data?.optOut ?? true); },
  });
  return { preference, save, sharing: save.isPending ? save.variables : preference.data ? !preference.data.optOut : false };
}

export function AnalyticsProvider({ children }: { children: ReactNode }) {
  const { userId, status } = useAuth();
  const { preference } = useUsageSharing();
  const me = useMe(status === "signedIn");
  const cities = useCities();
  const citySlug = cities.data?.find((city) => city.id === me.data?.cityId)?.slug ?? null;
  const segments = useSegments();
  const screen = segments.join("/") || "index";
  useEffect(() => { session.setContext({ city_slug: citySlug }); }, [citySlug]);
  useEffect(() => {
    void session.configure(status === "signedIn" ? userId : null, preference.data?.optOut ?? true);
    return () => { void session.configure(null, true); };
  }, [userId, status, preference.data?.optOut]);
  useEffect(() => {
    const opened = () => track("application_opened", { platform: Platform.OS });
    let previous = AppState.currentState;
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active" && previous !== "active") opened();
      previous = next;
    });
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    const viewed = () => track("screen_viewed", { screen });
    viewed();
    return session.subscribe(viewed);
  }, [screen]);
  return <>{children}</>;
}
