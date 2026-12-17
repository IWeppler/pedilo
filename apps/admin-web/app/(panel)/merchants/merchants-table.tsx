"use client";

import type { DirectoryMerchant } from "@pedilo/api-client";
import { formatARS, INTEREST_CATEGORY_LABELS, localArgentinePhone } from "@pedilo/domain";
import Link from "next/link";
import { useState } from "react";

import { ContactButton } from "@/components/contacts/contact-button";
import type { Person } from "@/components/contacts/person";
import { PersonPanel } from "@/components/contacts/person-panel";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { rowTarget } from "@/lib/row-target";
import { cn } from "@/lib/utils";

import { FEE_STATUS, SITUATIONS } from "./situation";

/** Una fila por comercio: los registrados abren su ficha; los interesados, lo que contestaron en la web. */
export function MerchantsTable({ items }: { items: DirectoryMerchant[] }) {
  const [open, setOpen] = useState(false);
  const [person, setPerson] = useState<Person | null>(null);
  return (
    <div className="overflow-hidden rounded-xl border">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="pl-4">Comercio</TableHead>
            <TableHead className="max-sm:hidden">Estado</TableHead>
            <TableHead className="max-lg:hidden">Cuota del mes</TableHead>
            <TableHead className="text-right max-lg:hidden">Pedidos en 30 días</TableHead>
            <TableHead className="text-right">Debe</TableHead>
            <TableHead className="pr-4">
              <span className="sr-only">Escribirle</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((m) => {
            const { contact, merchantId } = m;
            const category = m.category ?? (contact && "businessName" in contact.answers ? INTEREST_CATEGORY_LABELS[contact.answers.category] : null);
            const situation = <Badge variant={SITUATIONS[m.situation].variant}>{SITUATIONS[m.situation].label}</Badge>;
            return (
              <TableRow key={merchantId ?? contact?.id} className="relative">
                <TableCell className="w-full max-w-0 py-2 pl-4">
                  {merchantId ? (
                    <Link href={`/merchants/${merchantId}`} className={rowTarget}>
                      {m.name}
                    </Link>
                  ) : (
                    <button
                      type="button"
                      aria-haspopup="dialog"
                      className={rowTarget}
                      onClick={() => {
                        setPerson(contact);
                        setOpen(true);
                      }}
                    >
                      {m.name}
                    </button>
                  )}
                  <p className="truncate text-xs text-muted-foreground tabular-nums">
                    {[category, localArgentinePhone(m.phone) || m.contactPhone].filter(Boolean).join(" · ")}
                  </p>
                  <div className="mt-1 sm:hidden">{situation}</div>
                </TableCell>
                <TableCell className="max-sm:hidden">{situation}</TableCell>
                <TableCell className="max-lg:hidden">
                  {m.fee?.amountMinor === 0 ? (
                    "Sin cargo"
                  ) : m.fee ? (
                    <>
                      {FEE_STATUS[m.fee.status]}
                      <p className="text-xs text-muted-foreground tabular-nums">{formatARS(m.fee.amountMinor)}</p>
                    </>
                  ) : (
                    <Nothing />
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums max-lg:hidden">{m.orders30d > 0 ? m.orders30d : <Nothing />}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {m.debtMinor > 0 ? (
                    <>
                      <span className="font-medium">{formatARS(m.debtMinor)}</span>
                      <p className={cn("text-xs", m.lateDays > 0 ? "text-destructive" : "text-muted-foreground")}>
                        {m.lateDays > 0 ? `hace ${m.lateDays} ${m.lateDays === 1 ? "día" : "días"}` : "no venció"}
                      </p>
                    </>
                  ) : (
                    <Nothing />
                  )}
                </TableCell>
                <TableCell className="pr-4">
                  <ContactButton name={m.name} phone={m.phone} email={null} compact className="relative z-10 w-full" />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {person && <PersonPanel person={person} open={open} onOpenChange={setOpen} />}
    </div>
  );
}

const Nothing = () => <span className="text-muted-foreground">–</span>;
