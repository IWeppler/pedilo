"use client";

import { Dialog } from "@base-ui/react/dialog";
import { formatARS } from "@pedilo/domain";
import { formatDateTime } from "@pedilo/web-utils";
import { Loader2, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { Fragment, type ReactNode, useEffect, useId, useRef, useState, useSyncExternalStore, useTransition } from "react";

import { COURIER_STATUS } from "@/app/(panel)/couriers/status";
import { quickSearch } from "@/app/(panel)/orders/actions";
import { MerchantStatusBadge } from "@/components/merchant-status-badge";
import { PANEL_SECTIONS } from "@/components/nav-link";
import { OrderStatusBadge } from "@/components/order-status-badge";
import { Badge } from "@/components/ui/badge";
import { readRecentOrders } from "@/lib/recent-orders";
import { cn } from "@/lib/utils";

const WAIT_MS = 180;
/** El spinner solo si tarda: en una respuesta rápida, un parpadeo se siente más lento. */
const SPINNER_AFTER_MS = 250;

const noopSubscribe = () => () => {};
/** ⌘K en Mac, Ctrl K en el resto. En el servidor, Ctrl K. */
function useShortcutLabel() {
  return useSyncExternalStore(
    noopSubscribe,
    () => (/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl K"),
    () => "Ctrl K",
  );
}

/**
 * Buscar en todo el panel (ADR 0102): Ctrl+K (⌘K en Mac) o el botón del navbar. Pedidos, comercios,
 * repartidores, clientes y secciones, agrupados. Sin animación: se abre muchas veces por día y tiene
 * que sentirse instantáneo. Flechas para moverse, Enter para abrir.
 */
export function OrderSearch() {
  const [open, setOpen] = useState(false);
  const shortcut = useShortcutLabel();

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((v) => !v);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger
        className="inline-flex h-8 items-center gap-2 rounded-lg border bg-background px-2.5 text-sm text-muted-foreground outline-none transition-[color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-[0.97] max-sm:size-11 max-sm:justify-center max-sm:px-0"
        aria-label="Buscar en el panel"
      >
        <Search className="size-4" aria-hidden />
        <span className="max-sm:hidden">Buscar</span>
        <kbd className="ml-3 rounded border bg-muted px-1.5 font-sans text-[11px] leading-5 max-sm:hidden">{shortcut}</kbd>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/30" />
        <Dialog.Popup className="fixed top-[12vh] left-1/2 z-50 w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-xl border bg-background text-sm shadow-2xl outline-none">
          <Dialog.Title className="sr-only">Buscar en el panel</Dialog.Title>
          {open && <SearchBody onNavigate={() => setOpen(false)} />}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

type Found = Awaited<ReturnType<typeof quickSearch>>;
const EMPTY: Found = { orders: [], merchants: [], couriers: [], customers: [] };

/** Sin tildes ni mayúsculas, para comparar con los nombres de las secciones. */
const plain = (v: string) => v.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

type Option = { key: string; href: string; group: string; content: ReactNode };

function SearchBody({ onNavigate }: { onNavigate: () => void }) {
  const router = useRouter();
  const listId = useId();
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Found>(EMPTY);
  const [searched, setSearched] = useState("");
  const [active, setActive] = useState(0);
  const [pending, startTransition] = useTransition();
  const [slow, setSlow] = useState(false);
  const [recent] = useState(readRecentOrders);
  const list = useRef<HTMLDivElement>(null);
  const latest = useRef("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!pending) return;
    const id = setTimeout(() => setSlow(true), SPINNER_AFTER_MS);
    return () => {
      clearTimeout(id);
      setSlow(false);
    };
  }, [pending]);
  // Con las flechas, la opción marcada queda siempre a la vista.
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const query = q.trim();
  const ready = query.length >= 2;
  const options = buildOptions(query, ready ? found : EMPTY, recent);

  function search(value: string) {
    setQ(value);
    setActive(0);
    clearTimeout(timer.current);
    const next = value.trim();
    latest.current = next;
    if (next.length < 2) {
      setFound(EMPTY);
      setSearched("");
      return;
    }
    timer.current = setTimeout(() => {
      startTransition(async () => {
        const result = await quickSearch(next).catch(() => EMPTY);
        if (latest.current !== next) return; // llegó tarde: ya se escribió otra cosa
        setFound(result);
        setSearched(next);
        setActive(0);
      });
    }, WAIT_MS);
  }

  function go(href: string) {
    onNavigate();
    router.push(href);
  }

  const nothing = ready && searched === query && options.length === 0;

  return (
    <>
      <div className="flex items-center gap-3 border-b px-4">
        {slow ? <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" aria-hidden /> : <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
        <input
          autoFocus
          value={q}
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (!options.length) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((i) => (i + 1) % options.length);
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((i) => (i - 1 + options.length) % options.length);
            } else if (e.key === "Enter") {
              e.preventDefault();
              go(options[Math.min(active, options.length - 1)]!.href);
            }
          }}
          role="combobox"
          aria-expanded={options.length > 0}
          aria-controls={listId}
          aria-activedescendant={options.length ? `${listId}-${Math.min(active, options.length - 1)}` : undefined}
          aria-label="Buscar en el panel"
          placeholder="Pedido, comercio, repartidor, cliente o sección"
          maxLength={80}
          className="h-12 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground sm:text-sm"
        />
        <kbd className="rounded border bg-muted px-1.5 text-[11px] leading-5 text-muted-foreground max-sm:hidden">Esc</kbd>
      </div>

      {options.length === 0 ? (
        <p className="px-4 py-6 text-muted-foreground">
          {nothing ? (
            <>Nada coincide con «{query}». Probá con los últimos números del teléfono o con parte del nombre.</>
          ) : (
            <>
              Un código como <span className="font-mono text-foreground">P-7K3Q</span>, un teléfono, el nombre de un comercio, repartidor o cliente, o una sección
              como «liquidaciones».
            </>
          )}
        </p>
      ) : (
        <div ref={list} id={listId} role="listbox" aria-label="Resultados" className="max-h-[60vh] overflow-y-auto overscroll-contain p-1.5">
          {options.map((o, i) => (
            <Fragment key={o.key}>
              {o.group !== options[i - 1]?.group && (
                <p role="presentation" className="px-3 pt-2 pb-1 text-xs text-muted-foreground">
                  {o.group}
                </p>
              )}
              <div
                id={`${listId}-${i}`}
                role="option"
                aria-selected={active === i}
                onMouseMove={() => setActive(i)}
                onClick={() => go(o.href)}
                className={cn("cursor-pointer rounded-lg px-3 py-2", active === i && "bg-muted")}
              >
                {o.content}
              </div>
            </Fragment>
          ))}
        </div>
      )}
    </>
  );
}

/** El orden de los grupos: lo más buscado en soporte primero; las secciones al final. */
function buildOptions(query: string, found: Found, recent: ReturnType<typeof readRecentOrders>): Option[] {
  if (!query) {
    return recent.map((r) => ({
      key: `r-${r.id}`,
      href: `/orders/${r.id}`,
      group: "Abiertos hace poco",
      content: (
        <span className="flex items-center gap-3">
          <span className="font-mono font-medium">{r.code}</span>
          <span className="min-w-0 truncate">
            {r.merchant} <span className="text-muted-foreground">· {r.customer}</span>
          </span>
        </span>
      ),
    }));
  }
  const options: Option[] = [];
  for (const r of found.orders) {
    options.push({
      key: `o-${r.id}`,
      href: `/orders/${r.id}`,
      group: "Pedidos",
      content: (
        <span className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-0.5">
          <span className="font-mono font-medium">{r.code}</span>
          <span className="min-w-0 truncate">
            {r.merchant.name} <span className="text-muted-foreground">· {r.customer.name}</span>
          </span>
          <OrderStatusBadge status={r.status} />
          <span />
          <span className="min-w-0 truncate text-xs text-muted-foreground tabular-nums">
            {r.customer.phone} · {formatDateTime(r.createdAt)}
          </span>
          <span className="text-right text-xs tabular-nums">{formatARS(r.totalMinor)}</span>
        </span>
      ),
    });
  }
  if (found.orders.length > 0) {
    options.push({
      key: "o-all",
      href: `/orders?${new URLSearchParams({ q: query })}`,
      group: "Pedidos",
      content: <span className="text-muted-foreground">Ver todos los pedidos que coinciden</span>,
    });
  }
  for (const m of found.merchants) {
    options.push({
      key: `m-${m.id}`,
      href: `/merchants/${m.id}`,
      group: "Comercios",
      content: (
        <span className="flex items-center gap-3">
          <span className="min-w-0 flex-1 truncate font-medium">{m.name}</span>
          {m.phone && <span className="text-xs text-muted-foreground tabular-nums">{m.phone}</span>}
          <MerchantStatusBadge status={m.status} />
        </span>
      ),
    });
  }
  for (const c of found.couriers) {
    const status = COURIER_STATUS[c.status as keyof typeof COURIER_STATUS];
    options.push({
      key: `c-${c.id}`,
      href: `/couriers?${new URLSearchParams({ q: c.phone })}`,
      group: "Repartidores",
      content: (
        <span className="flex items-center gap-3">
          <span className="min-w-0 flex-1 truncate font-medium">{c.name}</span>
          <span className="text-xs text-muted-foreground tabular-nums">{c.phone}</span>
          {status && <Badge variant={status.variant}>{status.label}</Badge>}
        </span>
      ),
    });
  }
  for (const c of found.customers) {
    options.push({
      key: `u-${c.userId}`,
      href: `/customers?${new URLSearchParams({ q: c.phone })}`,
      group: "Clientes",
      content: (
        <span className="flex items-center gap-3">
          <span className="min-w-0 flex-1 truncate font-medium">{c.name}</span>
          <span className="truncate text-xs text-muted-foreground tabular-nums">{[c.phone, c.email].filter(Boolean).join(" · ")}</span>
        </span>
      ),
    });
  }
  const words = plain(query).split(/\s+/);
  for (const s of PANEL_SECTIONS) {
    const label = plain(s.label);
    if (!words.every((w) => label.split(/\s+/).some((part) => part.startsWith(w)))) continue;
    options.push({
      key: `s-${s.href}`,
      href: s.href,
      group: "Ir a",
      content: (
        <span className="flex items-center gap-3">
          <span className="font-medium">{s.label}</span>
          {s.group && <span className="text-xs text-muted-foreground">{s.group}</span>}
        </span>
      ),
    });
  }
  return options;
}
