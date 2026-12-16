import { cityKey, cleanSource, type InterestAudience, type InterestCategory, parseContact, type WouldUse } from "@pedilo/domain";
import { count, desc, eq } from "drizzle-orm";

import type { Db } from "../../db/client";
import { badRequest, notFound } from "../../lib/errors";
import { type Actor, recordAudit } from "../audit/service";
import { type CourierAnswers, type CustomerAnswers, interestSignups, type InterestSignupRow, type MerchantAnswers } from "./schema";

export type InterestInput = {
  name: string;
  contact: string;
  city: string;
  promoOptIn: boolean;
  source?: string | null | undefined;
  /** Campo que una persona no ve: si viene con algo, lo llenó un bot. */
  trap?: string | undefined;
} & (
  | { audience: "CUSTOMER"; answers: CustomerAnswers }
  | { audience: "MERCHANT"; answers: MerchantAnswers }
  | { audience: "COURIER"; answers: CourierAnswers }
);

export async function saveInterest(db: Db, input: InterestInput, now = new Date()): Promise<void> {
  if (input.trap) return;
  const contact = parseContact(input.contact);
  // A un comercio o un repartidor se lo llama: hace falta el celular.
  if (!contact || (input.audience !== "CUSTOMER" && !contact.phone)) {
    throw badRequest(
      input.audience === "CUSTOMER"
        ? "Revisá el celular (sin 0 ni 15) o el email."
        : "Revisá el celular: va con la característica, sin 0 ni 15.",
      { reason: "INVALID_CONTACT" },
    );
  }
  const values = {
    name: input.name,
    ...contact,
    city: input.city,
    cityKey: cityKey(input.city),
    answers: input.answers,
    promoOptInAt: input.promoOptIn ? now : null,
  };
  // Si vuelve a completarlo vale lo último, salvo el origen: cuenta el que la trajo.
  await db
    .insert(interestSignups)
    .values({ ...values, audience: input.audience, contactKey: contact.phone ?? contact.email, source: cleanSource(input.source) })
    .onConflictDoUpdate({ target: [interestSignups.audience, interestSignups.contactKey], set: { ...values, updatedAt: now } });
}

export const INTEREST_PAGE_SIZE = 50;

function tally<T>(values: T[]): { value: T; count: number }[] {
  const counts = new Map<T, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].map(([value, n]) => ({ value, count: n })).sort((a, b) => b.count - a.count);
}

/** Resumen de todas las respuestas y una página de la lista, la más nueva primero. */
export async function interestReport(db: Db, { audience, page }: { audience?: InterestAudience | undefined; page: number }) {
  const where = audience ? eq(interestSignups.audience, audience) : undefined;
  const [all, items, [filtered]] = await Promise.all([
    db
      .select({
        audience: interestSignups.audience,
        city: interestSignups.city,
        cityKey: interestSignups.cityKey,
        source: interestSignups.source,
        answers: interestSignups.answers,
      })
      .from(interestSignups)
      .orderBy(interestSignups.createdAt),
    db
      .select()
      .from(interestSignups)
      .where(where)
      .orderBy(desc(interestSignups.createdAt), desc(interestSignups.id))
      .limit(INTEREST_PAGE_SIZE)
      .offset((page - 1) * INTEREST_PAGE_SIZE),
    db.select({ n: count() }).from(interestSignups).where(where),
  ]);

  const totals: Record<InterestAudience, number> = { CUSTOMER: 0, MERCHANT: 0, COURIER: 0 };
  const wouldUse: Record<WouldUse, number> = { YES: 0, MAYBE: 0, NO: 0 };
  const categories: InterestCategory[] = [];
  const cityNames = new Map<string, string>();
  for (const row of all) {
    totals[row.audience]++;
    if (!cityNames.has(row.cityKey)) cityNames.set(row.cityKey, row.city);
    if (row.audience !== "CUSTOMER") continue;
    const answers = row.answers as CustomerAnswers;
    wouldUse[answers.wouldUse]++;
    categories.push(...new Set(answers.categories));
  }
  return {
    totals,
    wouldUse,
    categories: tally(categories).map(({ value, count: n }) => ({ category: value, count: n })),
    cities: tally(all.map((r) => r.cityKey)).map(({ value, count: n }) => ({ city: cityNames.get(value)!, count: n })),
    sources: tally(all.map((r) => r.source)).map(({ value, count: n }) => ({ source: value, count: n })),
    total: filtered?.n ?? 0,
    page,
    pageSize: INTEREST_PAGE_SIZE,
    items: items.map(toDto),
  };
}

const toDto = (r: InterestSignupRow) => ({
  id: r.id,
  audience: r.audience,
  name: r.name,
  phone: r.phone,
  email: r.email,
  city: r.city,
  source: r.source,
  answers: r.answers,
  promoOptIn: r.promoOptInAt !== null,
  createdAt: r.createdAt.toISOString(),
});

/** Pedido de borrado (Ley 25.326). La auditoría registra quién lo borró, sin los datos de la persona. */
export async function deleteInterest(db: Db, id: string, actor: Actor): Promise<void> {
  await db.transaction(async (tx) => {
    const [row] = await tx.delete(interestSignups).where(eq(interestSignups.id, id)).returning({ audience: interestSignups.audience });
    if (!row) throw notFound("Registro");
    await recordAudit(tx, actor, { action: "interest.deleted", entityType: "interest_signup", entityId: id, before: { audience: row.audience } });
  });
}
