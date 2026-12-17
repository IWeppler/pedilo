const day = new Intl.DateTimeFormat("es-AR", { day: "numeric", month: "numeric", year: "2-digit", timeZone: "America/Argentina/Buenos_Aires" });

/** ISO → «16/12/26», para las tablas. */
export const shortDay = (iso: string) => day.format(new Date(iso));

/** «2026-12-16» → «16/12». */
export const shortDate = (day: string) => `${Number(day.slice(8))}/${Number(day.slice(5, 7))}`;
