"use client";

import { Share2 } from "lucide-react";
import { type ReactNode, useState } from "react";

import { SidePanel } from "@/components/side-panel";
import { Button } from "@/components/ui/button";

import { SponsorLinkForm } from "./sponsor-link-form";

/** Compartir con un link privado. `children`: los links que ya existen. */
export function SharePanel({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" className="max-sm:h-11" onClick={() => setOpen(true)}>
        <Share2 aria-hidden /> Compartir
      </Button>
      <SidePanel
        open={open}
        onOpenChange={setOpen}
        title="Compartir"
        subtitle="Quien tenga el link ve los totales, nunca nombres, celulares ni comentarios."
      >
        <SponsorLinkForm />
        {children}
      </SidePanel>
    </>
  );
}
