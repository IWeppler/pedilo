import {
  cityKey,
  cleanSource,
  INTEREST_STAGES,
  type InterestAudience,
  type InterestCategory,
  type InterestStage,
  lastWeeks,
  parseContact,
  weekStart,
  type WouldUse,
} from "@pedilo/domain";
import { and, count, desc, eq } from "drizzle-orm";

import type { Db, DbOrTx } from "../../db/client";
import { badRequest, notFound } from "../../lib/errors";
import { type Actor, recordAudit } from "../audit/service";
import { type CourierAnswers, type CustomerAnswers, interestSignups, type InterestSignupRow, type MerchantAnswers, surveyResponses } from "./schema";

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
  if (!input.trap) await upsertSignup(db, input, { now });
}

/** Desde un cuestionario (`keepAnswers`): si ya estaba anotada, no toca lo que dejó en el formulario corto. */
export async function upsertSignup(
  db: DbOrTx,
  input: {
    audience: InterestAudience;
    answers: InterestSignupRow["answers"];
    contact: string;
    name?: string | undefined;
    city?: string | undefined;
    promoOptIn?: boolean;
    source?: string | null | undefined;
  },
  { keepAnswers = false, now }: { keepAnswers?: boolean; now: Date },
): Promise<string> {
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
    ...contact,
    // Lo que no se preguntó no pisa lo que ya había.
    ...(input.name && { name: input.name }),
    ...(input.city && { city: input.city, cityKey: cityKey(input.city) }),
    ...(input.promoOptIn !== undefined && { promoOptInAt: input.promoOptIn ? now : null }),
  };
  // Si vuelve a completarlo vale lo último, salvo el origen: cuenta el que la trajo.
  const [row] = await db
    .insert(interestSignups)
    .values({ ...values, answers: input.answers, audience: input.audience, contactKey: contact.phone ?? contact.email, source: cleanSource(input.source) })
    .onConflictDoUpdate({ target: [interestSignups.audience, interestSignups.contactKey], set: { ...values, ...(!keepAnswers && { answers: input.answers }), updatedAt: now } })
    .returning({ id: interestSignups.id });
  return row!.id;
}

export const INTEREST_PAGE_SIZE = 50;
const WEEKS = 12;

function tally<T>(values: T[]): { value: T; count: number }[] {
  const counts = new Map<T, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].map(([value, n]) => ({ value, count: n })).sort((a, b) => b.count - a.count);
}

const perAudience = <T>(make: () => T): Record<InterestAudience, T> => ({ CUSTOMER: make(), MERCHANT: make(), COURIER: make() });

/** Totales de todas las respuestas, sin datos personales. Lo usan el admin y el informe para patrocinadores. */
export async function interestSummary(db: Db, now = new Date()) {
  const all = await db
    .select({
      audience: interestSignups.audience,
      stage: interestSignups.stage,
      city: interestSignups.city,
      cityKey: interestSignups.cityKey,
      source: interestSignups.source,
      answers: interestSignups.answers,
      createdAt: interestSignups.createdAt,
    })
    .from(interestSignups)
    .orderBy(interestSignups.createdAt);

  const totals = perAudience(() => 0);
  const stages = perAudience(() => Object.fromEntries(INTEREST_STAGES.map((s) => [s, 0])) as Record<InterestStage, number>);
  const weeks = new Map(lastWeeks(WEEKS, now).map((week) => [week, { week, ...perAudience(() => 0) }]));
  const wouldUse: Record<WouldUse, number> = { YES: 0, MAYBE: 0, NO: 0 };
  const categories: InterestCategory[] = [];
  const merchantCategories: InterestCategory[] = [];
  const cityNames = new Map<string, string>();
  const joined = new Map<string | null, number>();
  for (const row of all) {
    totals[row.audience]++;
    stages[row.audience][row.stage]++;
    const week = weeks.get(weekStart(row.createdAt));
    if (week) week[row.audience]++;
    if (row.cityKey && row.city && !cityNames.has(row.cityKey)) cityNames.set(row.cityKey, row.city);
    if (row.stage === "JOINED") joined.set(row.source, (joined.get(row.source) ?? 0) + 1);
    if (row.audience === "MERCHANT") merchantCategories.push((row.answers as MerchantAnswers).category);
    if (row.audience !== "CUSTOMER") continue;
    const answers = row.answers as CustomerAnswers;
    wouldUse[answers.wouldUse]++;
    categories.push(...new Set(answers.categories));
  }
  const byCategory = (list: InterestCategory[]) => tally(list).map(({ value, count: n }) => ({ category: value, count: n }));
  return {
    totals,
    stages,
    weeks: [...weeks.values()],
    wouldUse,
    categories: byCategory(categories),
    merchantCategories: byCategory(merchantCategories),
    cities: tally(all.flatMap((r) => r.cityKey ?? [])).map(({ value, count: n }) => ({ city: cityNames.get(value)!, count: n })),
    sources: tally(all.map((r) => r.source)).map(({ value, count: n }) => ({ source: value, count: n, joined: joined.get(value) ?? 0 })),
  };
}

/** Resumen y una página de la lista, la más nueva primero. */
export async function interestReport(
  db: Db,
  { audience, stage, page }: { audience?: InterestAudience | undefined; stage?: InterestStage | undefined; page: number },
) {
  const where = and(audience && eq(interestSignups.audience, audience), stage && eq(interestSignups.stage, stage));
  const [summary, items, [filtered]] = await Promise.all([
    interestSummary(db),
    db
      .select({ signup: interestSignups, survey: surveyResponses.answers })
      .from(interestSignups)
      .leftJoin(surveyResponses, eq(surveyResponses.signupId, interestSignups.id))
      .where(where)
      .orderBy(desc(interestSignups.createdAt), desc(interestSignups.id))
      .limit(INTEREST_PAGE_SIZE)
      .offset((page - 1) * INTEREST_PAGE_SIZE),
    db.select({ n: count() }).from(interestSignups).where(where),
  ]);

  return {
    ...summary,
    total: filtered?.n ?? 0,
    page,
    pageSize: INTEREST_PAGE_SIZE,
    items: items.map(({ signup, survey }) => ({ ...toDto(signup), survey })),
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
  stage: r.stage,
  promoOptIn: r.promoOptInAt !== null,
  createdAt: r.createdAt.toISOString(),
});

export async function setInterestStage(db: Db, id: string, stage: InterestStage, actor: Actor): Promise<void> {
  await db.transaction(async (tx) => {
    const [row] = await tx.select({ stage: interestSignups.stage }).from(interestSignups).where(eq(interestSignups.id, id)).for("update");
    if (!row) throw notFound("Registro");
    if (row.stage === stage) return;
    await tx.update(interestSignups).set({ stage }).where(eq(interestSignups.id, id));
    await recordAudit(tx, actor, { action: "interest.stage_changed", entityType: "interest_signup", entityId: id, before: { stage: row.stage }, after: { stage } });
  });
}

/** Pedido de borrado (Ley 25.326). La auditoría registra quién lo borró, sin los datos de la persona. */
export async function deleteInterest(db: Db, id: string, actor: Actor): Promise<void> {
  await db.transaction(async (tx) => {
    const [row] = await tx.delete(interestSignups).where(eq(interestSignups.id, id)).returning({ audience: interestSignups.audience });
    if (!row) throw notFound("Registro");
    await recordAudit(tx, actor, { action: "interest.deleted", entityType: "interest_signup", entityId: id, before: { audience: row.audience } });
  });
}
