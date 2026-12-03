import { cn } from "@/lib/utils";

const WEEKDAYS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
const SHORT = ["Lu", "Ma", "Mi", "Ju", "Vi", "Sá", "Do"];
const HOURS = Array.from({ length: 24 }, (_, h) => h);

/**
 * Escala secuencial de un solo tono (el del texto), de claro a oscuro, en 5 pasos. El cero queda
 * en el fondo apagado para que «no hubo pedidos» no se confunda con «pocos».
 */
const STEPS = ["bg-foreground/10", "bg-foreground/25", "bg-foreground/45", "bg-foreground/65", "bg-foreground/90"];

/**
 * Pedidos por día de la semana y hora. Cada celda muestra el detalle al pasar el mouse (o con el
 * foco del teclado), y debajo van los horarios pico en texto: la misma información sin depender
 * del color.
 */
export function Heatmap({ cells }: { cells: { weekday: number; hour: number; orders: number }[] }) {
  const byKey = new Map(cells.map((c) => [`${c.weekday}-${c.hour}`, c.orders]));
  const max = Math.max(0, ...cells.map((c) => c.orders));
  const step = (n: number) => STEPS[Math.min(STEPS.length - 1, Math.floor((n / max) * STEPS.length - 1e-9))]!;
  const peaks = [...cells].sort((a, b) => b.orders - a.orders).slice(0, 5);
  const label = (weekday: number, hour: number, n: number) =>
    `${WEEKDAYS[weekday - 1]} de ${hour} a ${hour + 1} h: ${n} ${n === 1 ? "pedido" : "pedidos"}`;

  if (max === 0) return <p className="py-6 text-center text-sm text-muted-foreground">Sin pedidos en el período.</p>;

  return (
    <div className="grid gap-4">
      {/* Aire arriba: el contenedor con scroll recorta el tooltip de la primera fila. */}
      <div className="overflow-x-auto pt-5">
        <div className="grid min-w-[40rem] grid-cols-[2rem_repeat(24,minmax(0,1fr))] gap-0.5 text-[10px] text-muted-foreground">
          <span />
          {HOURS.map((h) => (
            <span key={h} className="text-center tabular-nums">
              {h % 3 === 0 ? h : ""}
            </span>
          ))}
          {SHORT.map((day, i) => (
            <div key={day} className="contents">
              <span className="flex items-center">{day}</span>
              {HOURS.map((h) => {
                const n = byKey.get(`${i + 1}-${h}`) ?? 0;
                const text = label(i + 1, h, n);
                return (
                  <span
                    key={h}
                    tabIndex={0}
                    aria-label={text}
                    className={cn(
                      "group/cell relative aspect-square min-h-4 rounded-[3px] outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      n === 0 ? "bg-muted" : step(n),
                    )}
                  >
                    <span
                      role="tooltip"
                      className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 rounded-md bg-popover px-2 py-1 text-xs whitespace-nowrap text-popover-foreground shadow-md ring-1 ring-foreground/10 group-hover/cell:block group-focus-visible/cell:block"
                    >
                      {text}
                    </span>
                  </span>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
        <p>
          <span className="font-medium text-foreground">Horarios pico:</span>{" "}
          {peaks.map((p) => `${WEEKDAYS[p.weekday - 1]} ${p.hour} h (${p.orders})`).join(" · ")}
        </p>
        <div className="flex items-center gap-1" aria-hidden>
          <span>Menos</span>
          <span className="size-3 rounded-[3px] bg-muted" />
          {STEPS.map((s) => (
            <span key={s} className={cn("size-3 rounded-[3px]", s)} />
          ))}
          <span>Más</span>
        </div>
      </div>
    </div>
  );
}
