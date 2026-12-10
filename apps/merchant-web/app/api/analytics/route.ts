import { ApiError, unwrap } from "@pedilo/api-client";
import { NextRequest, NextResponse } from "next/server";
import { apiClient } from "@/lib/api";
import { getToken } from "@/lib/session";

async function preference(request?: NextRequest) {
  const token = await getToken();
  if (!token) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const api = apiClient(token);
    const me = await unwrap(api.GET("/v1/me"));
    let result: { optOut: boolean };
    if (request) {
      const body = await request.json().catch(() => null) as { optOut?: unknown } | null;
      if (typeof body?.optOut !== "boolean") return NextResponse.json({ error: "invalid preference" }, { status: 400 });
      result = await unwrap(api.PUT("/v1/me/analytics/{app}", { params: { path: { app: "merchant" } }, body: { optOut: body.optOut } }));
    } else {
      result = await unwrap(api.GET("/v1/me/analytics/{app}", { params: { path: { app: "merchant" } } }));
    }
    return NextResponse.json({ userId: me.id, optOut: result.optOut }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: "preference unavailable" }, { status: error instanceof ApiError ? error.status : 503 });
  }
}

export async function GET() { return preference(); }
export async function PUT(request: NextRequest) {
  // This proxy uses the panel's httpOnly session cookies.
  if (request.headers.get("origin") !== request.nextUrl.origin) return NextResponse.json({ error: "invalid origin" }, { status: 403 });
  return preference(request);
}
