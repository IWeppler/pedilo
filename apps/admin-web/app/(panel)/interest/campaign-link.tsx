"use client";

import { type InterestAudience, interestLink } from "@pedilo/domain";
import { useId, useState } from "react";

import { NativeSelect } from "@/components/native-select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { CopyButton } from "./copy-button";

/** Arma el link de un formulario con el nombre de la campaña, para saber después cuál funcionó. */
export function CampaignLink({ siteUrl }: { siteUrl: string }) {
  const id = useId();
  const [audience, setAudience] = useState<InterestAudience | "ANY">("ANY");
  const [campaign, setCampaign] = useState("");
  const link = interestLink(siteUrl, audience, campaign);
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap gap-4">
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-form`}>Formulario</Label>
          <NativeSelect id={`${id}-form`} className="w-44" value={audience} onChange={(e) => setAudience(e.target.value as InterestAudience | "ANY")}>
            <option value="ANY">Cliente o comercio</option>
            <option value="CUSTOMER">Clientes</option>
            <option value="MERCHANT">Comercios</option>
            <option value="COURIER">Repartidores</option>
          </NativeSelect>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-campaign`}>Dónde lo vas a compartir</Label>
          <Input id={`${id}-campaign`} className="w-56" placeholder="QR de la plaza" maxLength={40} value={campaign} onChange={(e) => setCampaign(e.target.value)} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <output className="min-w-0 break-all text-sm">{link}</output>
        <CopyButton text={link} />
      </div>
    </div>
  );
}
