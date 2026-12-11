import { formatARS } from "@pedilo/domain";
import { formatDay } from "@pedilo/web-utils";
import Link from "next/link";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { merchantCall } from "@/lib/api";

/**
 * Mora del comercio (ADR 0068), arriba de todas las páginas del panel: aviso desde el día 1,
 * advertencia desde el día 5 y, desde el día 10, que el comercio no aparece en la app.
 */
export async function BillingNotice({ merchantId }: { merchantId: string }) {
  const debt = await merchantCall((api) => api.GET("/v1/merchants/{merchantId}/debt", { params: { path: { merchantId } } })).catch(() => null);
  if (!debt || debt.stage === "CURRENT") return null;
  const pay = (
    <Link href={`/m/${merchantId}/billing`} className="font-medium underline underline-offset-2">
      Pagar ahora
    </Link>
  );
  if (debt.pausedAt) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Tu comercio no aparece en la app</AlertTitle>
        <AlertDescription>
          <p>
            Tenés {formatARS(debt.totalMinor)} pendientes. Cuando lo pagues, tu comercio vuelve a aparecer solo. {pay}
          </p>
        </AlertDescription>
      </Alert>
    );
  }
  const warning = debt.stage === "WARNING" && debt.pauseAt;
  return (
    <Alert variant={warning ? "destructive" : "default"}>
      <AlertTitle>Tenés un pago pendiente</AlertTitle>
      <AlertDescription>
        <p>
          Son {formatARS(debt.totalMinor)}.
          {warning ? ` Si no lo pagás, el ${formatDay(debt.pauseAt!)} tu comercio deja de aparecer en la app.` : ""} {pay}
        </p>
      </AlertDescription>
    </Alert>
  );
}
