import { countAnswers, INTEREST_AUDIENCES, type InterestAudience, lastWeeks, lostPerMonthMinor, resultAnswers, type SurveyRecord, weekStart } from "@pedilo/domain";
import { desc, eq, isNull } from "drizzle-orm";

import type { Db } from "../../db/client";
import { interestSignups, surveyResponses } from "./schema";

/** Resultados de los formularios de la web (ADR 0090): totales por pregunta, nunca quién contestó qué. */

interface Respondent {
  audience: InterestAudience;
  answers: SurveyRecord;
  createdAt: Date;
}

const WEEKS = 12;
const MAX_COMMENTS = 100;
const COMMENT_QUESTIONS = ["fairPrice", "dependsOn", "doubts"] as const;

/** Uno por persona: quien dejó su contacto cuenta una vez aunque haya completado los dos formularios. */
export async function respondents(db: Db): Promise<Respondent[]> {
  const [known, anonymous] = await Promise.all([
    db
      .select({ audience: interestSignups.audience, short: interestSignups.answers, survey: surveyResponses.answers, createdAt: interestSignups.createdAt })
      .from(interestSignups)
      .leftJoin(surveyResponses, eq(surveyResponses.signupId, interestSignups.id)),
    db
      .select({ audience: surveyResponses.audience, survey: surveyResponses.answers, createdAt: surveyResponses.createdAt })
      .from(surveyResponses)
      .where(isNull(surveyResponses.signupId))
      .orderBy(desc(surveyResponses.createdAt)),
  ]);
  return [...known, ...anonymous.map((r) => ({ ...r, short: null }))]
    .map(({ audience, short, survey, createdAt }) => ({ audience, createdAt, answers: resultAnswers(audience, short, survey) }))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

const median = (values: number[]): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle]! : Math.round((sorted[middle - 1]! + sorted[middle]!) / 2);
};

const perAudience = <T>(make: (audience: InterestAudience) => T) =>
  Object.fromEntries(INTEREST_AUDIENCES.map((a) => [a, make(a)])) as Record<InterestAudience, T>;

function totalsOf(audience: InterestAudience, people: Respondent[]) {
  const answers = people.map((p) => p.answers);
  const losses = answers.flatMap((a) => lostPerMonthMinor(a.lostOrders, a.ticketMinor) ?? []);
  return { total: people.length, questions: countAnswers(audience, answers), merchantsLosing: losses.length, lostPerMonthMinor: median(losses) };
}

function weeksOf(people: Respondent[], now: Date) {
  const weeks = new Map(lastWeeks(WEEKS, now).map((week) => [week, 0]));
  for (const p of people) {
    const week = weekStart(p.createdAt);
    if (weeks.has(week)) weeks.set(week, weeks.get(week)! + 1);
  }
  return [...weeks].map(([week, total]) => ({ week, total }));
}

/** Totales sin textos escritos: lo que también puede ver un patrocinador. */
export async function resultTotals(db: Db, now = new Date()) {
  const people = await respondents(db);
  return { weeks: weeksOf(people, now), results: perAudience((a) => totalsOf(a, people.filter((p) => p.audience === a))) };
}

/** Para el admin: lo mismo, más lo que escribieron, sin decir quién. */
export async function interestResults(db: Db) {
  const people = await respondents(db);
  return perAudience((audience) => {
    const mine = people.filter((p) => p.audience === audience);
    const comments = COMMENT_QUESTIONS.map((question) => ({
      question,
      texts: mine.flatMap(({ answers: a }) => (typeof a[question] === "string" ? [a[question]] : [])).slice(0, MAX_COMMENTS),
    }));
    return { ...totalsOf(audience, mine), comments: comments.filter((c) => c.texts.length > 0) };
  });
}
