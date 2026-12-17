"use client";

import type { DirectoryCustomer } from "@pedilo/api-client";
import { localArgentinePhone } from "@pedilo/domain";
import { useState } from "react";

import { ContactButton } from "@/components/contacts/contact-button";
import type { Person } from "@/components/contacts/person";
import { PersonPanel } from "@/components/contacts/person-panel";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { shortDay } from "@/lib/day";
import { rowTarget } from "@/lib/row-target";

/** Una fila por cliente. Los que se anotaron en la web abren lo que contestaron. */
export function CustomersTable({ items }: { items: DirectoryCustomer[] }) {
  const [open, setOpen] = useState(false);
  const [person, setPerson] = useState<Person | null>(null);
  return (
    <div className="overflow-hidden rounded-xl border">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="pl-4">Cliente</TableHead>
            <TableHead className="max-sm:hidden">Cuenta</TableHead>
            <TableHead className="text-right">Pedidos</TableHead>
            <TableHead className="text-right max-lg:hidden">Último pedido</TableHead>
            <TableHead className="text-right max-lg:hidden">Desde</TableHead>
            <TableHead className="pr-4">
              <span className="sr-only">Escribirle</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((c) => {
            const { contact } = c;
            const reach = localArgentinePhone(c.phone) || c.contactPhone || c.email || "";
            const name = c.name || reach;
            const account = <Badge variant={contact ? "outline" : "secondary"}>{contact ? "Anotado en la web" : "Con cuenta"}</Badge>;
            return (
              <TableRow key={c.userId ?? contact?.id} className="relative">
                <TableCell className="w-full max-w-0 py-2 pl-4">
                  {contact ? (
                    <button
                      type="button"
                      aria-haspopup="dialog"
                      className={rowTarget}
                      onClick={() => {
                        setPerson(contact);
                        setOpen(true);
                      }}
                    >
                      {name}
                    </button>
                  ) : (
                    <p className="truncate font-medium">{name}</p>
                  )}
                  {reach !== name && <p className="truncate text-xs text-muted-foreground tabular-nums">{reach}</p>}
                  <div className="mt-1 sm:hidden">{account}</div>
                </TableCell>
                <TableCell className="max-sm:hidden">{account}</TableCell>
                <TableCell className="text-right tabular-nums">{c.orders > 0 ? c.orders : <Nothing />}</TableCell>
                <TableCell className="text-right tabular-nums max-lg:hidden">{c.lastOrderAt ? shortDay(c.lastOrderAt) : <Nothing />}</TableCell>
                <TableCell className="text-right text-muted-foreground tabular-nums max-lg:hidden">{shortDay(c.since)}</TableCell>
                <TableCell className="pr-4">
                  <ContactButton name={name} phone={c.phone} email={c.email} compact className="relative z-10 w-full" />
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
