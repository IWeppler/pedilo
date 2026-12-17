"use client";

import { Settings2 } from "lucide-react";
import { useState } from "react";

import { SidePanel } from "@/components/side-panel";
import { Button } from "@/components/ui/button";

import { ListingRule } from "./listing-rule";

/** Lo que vale para todos los comercios y se toca poco. */
export function OptionsPanel({ required, hidden }: { required: boolean; hidden: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" className="max-sm:h-11" onClick={() => setOpen(true)}>
        <Settings2 aria-hidden /> Opciones
      </Button>
      <SidePanel open={open} onOpenChange={setOpen} title="Opciones" subtitle="Valen para todos los comercios.">
        <ListingRule required={required} hidden={hidden} />
      </SidePanel>
    </>
  );
}
