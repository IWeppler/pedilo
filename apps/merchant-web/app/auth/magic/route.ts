import { type NextRequest, NextResponse } from "next/server";

import { createSupabaseServer } from "@/lib/supabase";

/**
 * Solo en desarrollo: entra con un link de un solo uso generado desde el admin de Supabase
 * (`token_hash` de `generate_link`), para probar el panel local con una cuenta real sin pasar por
 * Google, que vuelve a la URL de producción. En producción responde 404.
 * Redirige con una ruta relativa: en `next dev` `request.url` dice localhost aunque se haya entrado
 * por la IP de la red, y la sesión quedaría en otro host.
 */
const goTo = (path: string) => new NextResponse(null, { status: 307, headers: { Location: path } });

export async function GET(request: NextRequest) {
  if (process.env.NODE_ENV === "production") return new NextResponse(null, { status: 404 });
  const tokenHash = request.nextUrl.searchParams.get("token_hash");
  if (tokenHash) {
    const supabase = await createSupabaseServer();
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: "magiclink" });
    if (!error) return goTo("/");
  }
  return goTo("/login?reason=link");
}
