"use client";

import { useEffect } from "react";

import { Button } from "@/components/ui/button";

/** Abre el diálogo de impresión apenas carga; los botones no salen en el papel. */
export function PrintBar() {
  useEffect(() => {
    const id = window.setTimeout(() => window.print(), 300);
    return () => window.clearTimeout(id);
  }, []);
  return (
    <div className="flex justify-center gap-2 p-3 print:hidden">
      <Button size="sm" onClick={() => window.print()}>
        Imprimir
      </Button>
      <Button size="sm" variant="outline" onClick={() => window.close()}>
        Cerrar
      </Button>
    </div>
  );
}
