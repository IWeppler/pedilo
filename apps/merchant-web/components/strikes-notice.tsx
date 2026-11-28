import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getMyMerchant } from "@/lib/api";

const CONSEQUENCE = [
  "",
  "Si se repite, tu local va a bajar en la lista de la app.",
  "Tu local aparece más abajo en la lista de la app. Una advertencia más y se pausa.",
  "Tu local está pausado. Escribinos para reactivarlo.",
];

/**
 * Advertencias por cancelaciones vigentes (control de fugas, ADR 0038). Se ve en todas las páginas
 * del panel, arriba, para que no pase desapercibida.
 */
export async function StrikesNotice({ merchantId }: { merchantId: string }) {
  const merchant = await getMyMerchant(merchantId);
  const last = merchant.strikes.at(-1);
  if (!last) return null;
  const level = Math.min(3, merchant.strikes.length);
  return (
    <Alert variant={level >= 2 ? "destructive" : "default"}>
      <AlertTitle>
        Advertencia {level} de 3 por cancelaciones
      </AlertTitle>
      <AlertDescription>
        {last.reason} {CONSEQUENCE[level]} Las advertencias vencen a los 90 días.
      </AlertDescription>
    </Alert>
  );
}
