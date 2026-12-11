"use client";

import { initialFormState } from "@pedilo/web-utils";
import { useActionState } from "react";

import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

import { setHomemade } from "../actions";

/** Sello «Hecho en casa» (ADR 0073): emprendedores que cocinan o producen en su casa. */
export function HomemadeCard({ merchantId, homemade }: { merchantId: string; homemade: boolean }) {
  const [state, action] = useActionState(setHomemade.bind(null, merchantId, !homemade), initialFormState);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          Hecho en casa
          {homemade && <Badge variant="secondary">Con sello</Badge>}
        </CardTitle>
        <CardDescription>
          Para emprendedores que cocinan o producen en su casa. En la app llevan el sello y aparecen en la sección «Hecho en casa» del inicio, además de en su
          rubro.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form action={action} className="grid gap-2">
          {state.message && (
            <Alert variant="destructive">
              <AlertDescription>{state.message}</AlertDescription>
            </Alert>
          )}
          <div>
            <SubmitButton pendingText="Guardando…">{homemade ? "Quitar el sello" : "Poner el sello «Hecho en casa»"}</SubmitButton>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
