"use client";

import { formatARSWhole, lostPerMonthMinor } from "@pedilo/domain";
import { formatDateTime } from "@pedilo/web-utils";
import type { ReactNode } from "react";

import { SidePanel } from "@/components/side-panel";

import { ContactButton } from "./contact-button";
import { DeleteContact } from "./delete-contact";
import { contactText, facts, names, type Person } from "./person";
import { SurveyAnswerList } from "./survey-answers";

/** Todo lo de una persona. */
export function PersonPanel({ person, open, onOpenChange }: { person: Person; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { title, owner } = names(person);
  const loss = person.survey && lostPerMonthMinor(person.survey.lostOrders, person.survey.ticketMinor);
  return (
    <SidePanel
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      subtitle={owner}
      footer={<DeleteContact key={person.id} id={person.id} name={title} onDeleted={() => onOpenChange(false)} />}
    >
      <ContactButton name={title} phone={person.phone} email={person.email} className="w-fit" />
      <dl className="grid grid-cols-[8.5rem_1fr] gap-x-4 gap-y-2.5">
        <Fact label={person.phone ? "Celular" : "Email"}>{contactText(person)}</Fact>
        {facts(person.answers).map(([label, value]) => (
          <Fact key={label} label={label}>
            {value}
          </Fact>
        ))}
        {person.source && <Fact label="Vino de">{person.source}</Fact>}
        <Fact label="Novedades">{person.promoOptIn ? "Acepta novedades y promociones" : "No las pidió"}</Fact>
        <Fact label="Se anotó">{formatDateTime(person.createdAt)}</Fact>
      </dl>
      {person.survey && person.audience !== "COURIER" && (
        <section className="grid gap-3 border-t pt-5">
          <h3 className="font-medium">Cuestionario</h3>
          {loss ? <p>Calcula que pierde {formatARSWhole(loss)} por mes.</p> : null}
          <SurveyAnswerList audience={person.audience} answers={person.survey} />
        </section>
      )}
    </SidePanel>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}
