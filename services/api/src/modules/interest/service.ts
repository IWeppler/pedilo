import { cityKey, cleanSource, type InterestAudience, parseContact } from "@pedilo/domain";
import { and, count, desc, eq, or, type SQL, sql, type SQLWrapper } from "drizzle-orm";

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

const CONTACTS_PAGE_SIZE = 50;

/** Para buscar «jose» y encontrar «José». */
const plain = (column: SQLWrapper) => sql`translate(lower(${column}), 'áéíóúüñ', 'aeiouun')`;

/** Quienes dejaron un celular o un email en la web, el último primero. */
export async function listContacts(db: Db, { audience, q, page }: { audience?: InterestAudience | undefined; q?: string | undefined; page: number }) {
  const where = and(audience && eq(interestSignups.audience, audience), q ? matches(q) : undefined);
  const [items, [found]] = await Promise.all([
    contactRows(db, where)
      .limit(CONTACTS_PAGE_SIZE)
      .offset((page - 1) * CONTACTS_PAGE_SIZE),
    db.select({ n: count() }).from(interestSignups).where(where),
  ]);
  return { total: found!.n, page, pageSize: CONTACTS_PAGE_SIZE, items: items.map(toContact) };
}

/** Todos los que dejaron sus datos, para las listas de comercios y de clientes (ADR 0091, ADR 0092). */
export const listContactsOf = async (db: Db, audience: InterestAudience) => (await contactRows(db, eq(interestSignups.audience, audience))).map(toContact);

const contactRows = (db: Db, where: SQL | undefined) =>
  db
    .select({ signup: interestSignups, survey: surveyResponses.answers })
    .from(interestSignups)
    .leftJoin(surveyResponses, eq(surveyResponses.signupId, interestSignups.id))
    .where(where)
    .orderBy(desc(interestSignups.createdAt), desc(interestSignups.id))
    .$dynamic();

/** Por nombre, comercio, email o parte del celular, escrito con o sin espacios y guiones. */
function matches(q: string) {
  const contains = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;
  const text = contains(cityKey(q));
  const digits = /^[\d\s+()-]+$/.test(q) ? q.replace(/\D/g, "") : "";
  return or(
    sql`${plain(interestSignups.name)} LIKE ${text}`,
    sql`${plain(sql`${interestSignups.answers}->>'businessName'`)} LIKE ${text}`,
    sql`${interestSignups.email} LIKE ${text}`,
    digits ? sql`${interestSignups.phone} LIKE ${contains(digits)}` : undefined,
  );
}

const toContact = ({ signup: r, survey }: { signup: InterestSignupRow; survey: typeof surveyResponses.$inferSelect["answers"] | null }) => ({
  id: r.id,
  audience: r.audience,
  name: r.name,
  phone: r.phone,
  email: r.email,
  city: r.city,
  source: r.source,
  answers: r.answers,
  promoOptIn: r.promoOptInAt !== null,
  survey,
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
