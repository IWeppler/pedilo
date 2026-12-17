import { formatDateTime } from "@pedilo/web-utils";

import { adminCall } from "@/lib/api";

import { RevokeLink } from "./revoke-link";

/** Los links que siguen abiertos. Uno cerrado o vencido ya no sirve para nada. */
export async function SponsorLinks() {
  const links = (await adminCall((api) => api.GET("/v1/admin/sponsor-links"))).filter((l) => l.active);
  if (links.length === 0) return null;
  return (
    <section className="grid gap-2 border-t pt-5">
      <h3 className="font-medium">Links abiertos</h3>
      <ul className="divide-y">
        {links.map((l) => (
          <li key={l.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
            <div className="grid min-w-0 gap-0.5">
              <p className="font-medium break-words">{l.label}</p>
              <p className="text-muted-foreground">{l.lastViewedAt ? `Última apertura: ${formatDateTime(l.lastViewedAt)}` : "Todavía no lo abrieron"}</p>
              <p className="text-muted-foreground">Vence: {formatDateTime(l.expiresAt)}</p>
              <p className="text-muted-foreground">
                {l.includesPlan ? "Inversor" : "Patrocinador"}
                {l.ordersSince && ", con los pedidos reales"}
              </p>
            </div>
            <RevokeLink id={l.id} label={l.label} />
          </li>
        ))}
      </ul>
    </section>
  );
}
