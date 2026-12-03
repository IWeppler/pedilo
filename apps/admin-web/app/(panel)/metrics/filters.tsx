"use client";

import { addDays, format, parse, startOfMonth, subDays, subMonths } from "date-fns";
import { es as esDateFns } from "date-fns/locale";
import { CalendarIcon } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { DateRange } from "react-day-picker";
import { es } from "react-day-picker/locale";

import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

const ALL_CITIES = "all";

/** Fechas `YYYY-MM-DD` como días del calendario (a medianoche local, sin zona horaria de por medio). */
const toDate = (iso: string) => parse(iso, "yyyy-MM-dd", new Date());
const toIso = (d: Date) => format(d, "yyyy-MM-dd");
const label = (d: Date) => format(d, "d MMM yyyy", { locale: esDateFns });

/**
 * Filtros de las métricas: período (calendario de rango con atajos) y ciudad. Cambiarlos navega
 * con los valores en la URL (`from`, `to`, `city`), así el reporte se puede compartir o recargar.
 */
export function MetricsFilters({
  tab,
  from,
  to,
  today,
  cityId,
  cities,
}: {
  /** Pestaña que se está viendo: se conserva al cambiar los filtros. */
  tab: string;
  from: string;
  to: string;
  today: string;
  cityId: string | null;
  cities: { id: string; name: string }[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DateRange | undefined>({ from: toDate(from), to: toDate(to) });

  const go = (next: { from: string; to: string; city: string | null }) => {
    const params = new URLSearchParams({ tab, from: next.from, to: next.to });
    if (next.city) params.set("city", next.city);
    startTransition(() => router.push(`${pathname}?${params}`));
  };

  const todayDate = toDate(today);
  const presets = [
    { label: "Últimos 7 días", from: subDays(todayDate, 6) },
    { label: "Últimos 30 días", from: subDays(todayDate, 29) },
    { label: "Últimos 90 días", from: subDays(todayDate, 89) },
    { label: "Este mes", from: startOfMonth(todayDate) },
    { label: "Últimos 12 meses", from: addDays(subMonths(todayDate, 12), 1) },
  ];

  const applyRange = (range: { from: Date; to: Date }) => {
    setDraft(range);
    setOpen(false);
    go({ from: toIso(range.from), to: toIso(range.to), city: cityId });
  };

  const cityItems = [{ value: ALL_CITIES, label: "Todas las ciudades" }, ...cities.map((c) => ({ value: c.id, label: c.name }))];

  return (
    <div className={cn("flex flex-wrap items-center gap-2 transition-opacity", pending && "opacity-60")} aria-busy={pending}>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          // Al cerrar sin aplicar, el calendario vuelve al período que se está viendo.
          if (!next) setDraft({ from: toDate(from), to: toDate(to) });
        }}
      >
        <PopoverTrigger render={<Button variant="outline" className="justify-start font-normal" />}>
          <CalendarIcon aria-hidden />
          {label(toDate(from))} – {label(toDate(to))}
        </PopoverTrigger>
        <PopoverContent align="start" className="w-auto">
          <div className="flex flex-col gap-3 sm:flex-row">
            <div className="flex flex-wrap gap-1 sm:flex-col">
              {presets.map((p) => (
                <Button key={p.label} variant="ghost" size="sm" className="justify-start" onClick={() => applyRange({ from: p.from, to: todayDate })}>
                  {p.label}
                </Button>
              ))}
            </div>
            <div className="grid gap-2">
              <Calendar
                mode="range"
                locale={es}
                numberOfMonths={2}
                defaultMonth={draft?.from ?? todayDate}
                selected={draft}
                onSelect={setDraft}
                disabled={{ after: todayDate }}
                max={366}
              />
              <div className="flex justify-end gap-2">
                <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
                  Cancelar
                </Button>
                <Button
                  size="sm"
                  disabled={!draft?.from}
                  onClick={() => draft?.from && applyRange({ from: draft.from, to: draft.to ?? draft.from })}
                >
                  Aplicar
                </Button>
              </div>
            </div>
          </div>
        </PopoverContent>
      </Popover>

      <Select
        items={cityItems}
        value={cityId ?? ALL_CITIES}
        onValueChange={(value) => go({ from, to, city: value && value !== ALL_CITIES ? value : null })}
      >
        <SelectTrigger className="min-w-44" aria-label="Ciudad">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {cityItems.map((c) => (
            <SelectItem key={c.value} value={c.value}>
              {c.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
