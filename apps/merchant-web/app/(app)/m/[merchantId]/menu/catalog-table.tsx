"use client";

import type { Category, MenuProduct, MenuSection } from "@pedilo/api-client";
import { formatARS, thumbnailUrl } from "@pedilo/domain";
import { minorToPesosInput, parsePesosToMinor, withConnection } from "@pedilo/web-utils";
import { Copy, ImageOff, Pencil, Search, Trash2, Undo2, X } from "lucide-react";
import Link from "next/link";
import { Fragment, type ReactNode, useEffect, useMemo, useOptimistic, useRef, useState, useTransition } from "react";

import { NativeSelect } from "@/components/native-select";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import { type BulkAction, bulkProducts, duplicateProduct, setProductPrice, toggleAvailability } from "./actions";

type Status = "all" | "active" | "paused" | "archived";
const NO_SECTION = "none";

type TableAction = () => Promise<{ error: string } | null>;
/** Cambio de una fila que se ve al instante y se guarda de fondo. */
type QuickChange = { id: string } & Partial<Pick<MenuProduct, "available" | "priceMinor">>;

const STATUS_TABS: Array<{ id: Status; label: string }> = [
  { id: "all", label: "Todos" },
  { id: "active", label: "A la venta" },
  { id: "paused", label: "Pausados" },
  { id: "archived", label: "Eliminados" },
];

function matchesStatus(p: MenuProduct, status: Status) {
  if (status === "archived") return !p.active;
  if (!p.active) return false;
  if (status === "active") return p.available;
  if (status === "paused") return !p.available;
  return true;
}

/** «2 variantes»; vacío si no hay. */
const plural = (n: number, one: string, many: string) => (n === 0 ? "" : `${n} ${n === 1 ? one : many}`);

/** Sin tildes ni mayúsculas, para que «cafe» encuentre «Café». */
const normalize = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Catálogo del comercio como tabla (ADR 0040): buscar, filtrar por sección y estado, elegir
 * varios para pausar / mover / eliminar juntos, y editar el precio sin entrar al producto.
 */
export function CatalogTable({
  merchantId,
  sections,
  products: savedProducts,
  productTypes,
  editable,
  sectionsButton,
}: {
  merchantId: string;
  sections: MenuSection[];
  products: MenuProduct[];
  productTypes: Category[];
  /** Al lado del filtro de secciones: abre el panel para armarlas. */
  sectionsButton?: ReactNode;
  editable: boolean;
}) {
  const [query, setQuery] = useState("");
  const [section, setSection] = useState<string>("all");
  const [status, setStatus] = useState<Status>("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [, startQuick] = useTransition();
  const [products, applyQuick] = useOptimistic(savedProducts, (list, { id, ...change }: QuickChange) =>
    list.map((p) => (p.id === id ? { ...p, ...change } : p)),
  );

  const typeName = useMemo(() => new Map(productTypes.map((t) => [t.id, t.name])), [productTypes]);
  const sectionById = useMemo(() => new Map(sections.map((s) => [s.id, s])), [sections]);

  const counts = useMemo(() => {
    const c: Record<Status, number> = { all: 0, active: 0, paused: 0, archived: 0 };
    for (const p of products) for (const t of STATUS_TABS) if (matchesStatus(p, t.id)) c[t.id]++;
    return c;
  }, [products]);

  const visible = useMemo(() => {
    const q = normalize(query.trim());
    return products.filter(
      (p) =>
        matchesStatus(p, status) &&
        (section === "all" || (section === NO_SECTION ? p.sectionId === null : p.sectionId === section)) &&
        (!q || normalize(p.name).includes(q) || normalize(p.description ?? "").includes(q) || (p.barcode ?? "").includes(q)),
    );
  }, [products, query, section, status]);

  // Agrupado por sección (en el orden del menú) cuando se ven todas; «Sin sección» al final.
  const groups = useMemo(() => {
    if (section !== "all") return [{ key: section, title: null as string | null, rows: visible }];
    const order = [...sections.map((s) => s.id), null];
    return order
      .map((id) => ({
        key: id ?? NO_SECTION,
        title: id ? (sectionById.get(id)?.name ?? "") : "Sin sección",
        rows: visible.filter((p) => p.sectionId === id),
      }))
      .filter((g) => g.rows.length > 0);
  }, [section, sections, sectionById, visible]);

  // La selección solo cuenta lo que se ve: al filtrar no se actúa sobre filas ocultas.
  const visibleIds = useMemo(() => new Set(visible.map((p) => p.id)), [visible]);
  const chosen = [...selected].filter((id) => visibleIds.has(id));
  const allChosen = visible.length > 0 && chosen.length === visible.length;

  const toggleOne = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const toggleAll = () => setSelected(allChosen ? new Set() : new Set(visible.map((p) => p.id)));

  const save = async (fn: TableAction): Promise<boolean> => {
    const { message } = await withConnection(async () => ({ message: (await fn())?.error }));
    if (message) setError(message);
    return !message;
  };
  const run = (fn: TableAction, after?: () => void) => {
    setError(null);
    startTransition(async () => {
      if (await save(fn)) after?.();
    });
  };
  /** Pausar y cambiar el precio: se ve ya, sin trabar las otras filas; si falla, vuelve atrás. */
  const quick = (change: QuickChange, fn: TableAction) => {
    setError(null);
    startQuick(async () => {
      applyQuick(change);
      await save(fn);
    });
  };
  const bulk = (action: BulkAction, sectionId?: string | null) =>
    run(() => bulkProducts(merchantId, chosen, action, sectionId), () => setSelected(new Set()));

  const archivedView = status === "archived";

  return (
    <div className="grid gap-3">
      {/* Filtros */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-48 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar por nombre o código…"
            aria-label="Buscar producto"
            className="pl-8"
          />
        </div>
        <NativeSelect
          value={section}
          onChange={(e) => setSection(e.target.value)}
          aria-label="Filtrar por sección"
          className="w-auto min-w-40"
        >
          <option value="all">Todas las secciones</option>
          {sections.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
              {!s.active ? " (oculta)" : ""}
            </option>
          ))}
          <option value={NO_SECTION}>Sin sección</option>
        </NativeSelect>
        {sectionsButton}
      </div>

      <div role="tablist" aria-label="Estado" className="flex flex-wrap gap-1">
        {STATUS_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={status === t.id}
            onClick={() => setStatus(t.id)}
            className={cn(
              "rounded-full border px-3 py-1 text-sm transition-colors pointer-coarse:py-2.5",
              status === t.id ? "border-foreground bg-foreground text-background" : "hover:bg-muted",
            )}
          >
            {t.label} <span className="tabular-nums opacity-70">{counts[t.id]}</span>
          </button>
        ))}
      </div>

      {/* Barra de acciones masivas */}
      {editable && chosen.length > 0 && (
        <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-lg border bg-background p-2 text-sm shadow-sm">
          <span className="px-1 font-medium tabular-nums">
            {chosen.length} {chosen.length === 1 ? "seleccionado" : "seleccionados"}
          </span>
          {archivedView ? (
            <Button size="sm" variant="outline" disabled={pending} onClick={() => bulk("restore")}>
              <Undo2 /> Restaurar
            </Button>
          ) : (
            <>
              <Button size="sm" variant="outline" disabled={pending} onClick={() => bulk("pause")}>
                Pausar
              </Button>
              <Button size="sm" variant="outline" disabled={pending} onClick={() => bulk("resume")}>
                Reanudar
              </Button>
              <NativeSelect
                value=""
                disabled={pending}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v) bulk("move", v === NO_SECTION ? null : v);
                }}
                aria-label="Mover a la sección"
                className="w-auto"
              >
                <option value="">Mover a…</option>
                {sections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
                <option value={NO_SECTION}>Sin sección</option>
              </NativeSelect>
              <ConfirmButton
                disabled={pending}
                label={<><Trash2 /> Eliminar</>}
                confirmLabel={`¿Eliminar ${chosen.length}?`}
                onConfirm={() => bulk("archive")}
              />
            </>
          )}
          <Button
            size="icon-sm"
            variant="ghost"
            className="ml-auto"
            aria-label="Quitar selección"
            onClick={() => setSelected(new Set())}
          >
            <X />
          </Button>
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      {/* Tabla */}
      <div className="rounded-lg border md:overflow-x-auto">
        {editable && visible.length > 0 && (
          <label className="flex items-center gap-3 px-3 py-2.5 text-sm text-muted-foreground md:hidden">
            <Checkbox checked={allChosen} indeterminate={chosen.length > 0 && !allChosen} onChange={toggleAll} label="Elegir todos" />
            Elegir todos
          </label>
        )}
        {/* En el celular cada producto es una fila de dos renglones: nombre e interruptor, precio y acciones. */}
        <table className="block w-full text-sm md:table">
          <thead className="hidden bg-muted/50 md:table-header-group text-left text-xs text-muted-foreground">
            <tr>
              {editable && (
                <th className="w-10 px-3 py-2">
                  <Checkbox
                    checked={allChosen}
                    indeterminate={chosen.length > 0 && !allChosen}
                    onChange={toggleAll}
                    label="Elegir todos"
                    disabled={visible.length === 0}
                  />
                </th>
              )}
              <th className="w-14 px-2 py-2">
                <span className="sr-only">Imagen</span>
              </th>
              <th className="px-2 py-2 font-medium">Nombre</th>
              <th className="hidden px-2 py-2 font-medium md:table-cell">Categorías</th>
              <th className="px-2 py-2 font-medium">Precio de venta</th>
              {editable && <th className="px-2 py-2 text-center font-medium">{archivedView ? "" : "A la venta"}</th>}
              {editable && (
                <th className="px-2 py-2">
                  <span className="sr-only">Acciones</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody className="block md:table-row-group">
            {visible.length === 0 && (
              <tr className="block md:table-row">
                <td colSpan={7} className="block px-3 py-10 md:table-cell text-center text-muted-foreground">
                  {products.length === 0
                    ? "Todavía no hay productos. Creá el primero con «Nuevo producto»."
                    : "No hay productos con estos filtros."}
                </td>
              </tr>
            )}
            {groups.map((g) => (
              <Fragment key={g.key}>
                {g.title !== null && (
                  <tr className="block border-t bg-muted/30 md:table-row">
                    <td colSpan={7} className="block px-3 py-1.5 md:table-cell text-xs font-medium text-muted-foreground">
                      {g.title} · {g.rows.length}
                    </td>
                  </tr>
                )}
                {g.rows.map((p) => (
                  <ProductRow
                    key={p.id}
                    product={p}
                    merchantId={merchantId}
                    editable={editable}
                    selected={selected.has(p.id)}
                    onSelect={() => toggleOne(p.id)}
                    sectionName={p.sectionId ? sectionById.get(p.sectionId)?.name : undefined}
                    sectionHidden={p.sectionId ? sectionById.get(p.sectionId)?.active === false : false}
                    typeName={p.categoryId ? typeName.get(p.categoryId) : undefined}
                    run={run}
                    quick={quick}
                    busy={pending}
                  />
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ProductRow({
  product: p,
  merchantId,
  editable,
  selected,
  onSelect,
  sectionName,
  sectionHidden,
  typeName,
  run,
  quick,
  busy,
}: {
  product: MenuProduct;
  merchantId: string;
  editable: boolean;
  selected: boolean;
  onSelect: () => void;
  sectionName: string | undefined;
  sectionHidden: boolean;
  typeName: string | undefined;
  run: (fn: TableAction, after?: () => void) => void;
  quick: (change: QuickChange, fn: TableAction) => void;
  busy: boolean;
}) {
  const editHref = `/m/${merchantId}/menu/products/${p.id}`;
  const details = [plural(p.variants.length, "variante", "variantes"), plural(p.modifierGroups.length, "grupo de opciones", "grupos de opciones")]
    .filter(Boolean)
    .join(" · ");
  return (
    <tr
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-1 border-t px-3 py-2 align-middle md:table-row",
        selected && "bg-primary/5",
        !p.active && "opacity-60",
      )}
    >
      {editable && (
        <td className="md:px-3 md:py-2">
          <Checkbox checked={selected} onChange={onSelect} label={`Elegir ${p.name}`} />
        </td>
      )}
      <td className="md:px-2 md:py-2">
        <Link href={editHref} tabIndex={-1} aria-hidden>
          {p.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- ya viene optimizada (WebP) desde la API
            <img src={thumbnailUrl(p.imageUrl)} alt="" loading="lazy" className="size-10 rounded-md object-cover" />
          ) : (
            <div className="grid size-10 place-items-center rounded-md bg-muted text-muted-foreground">
              <ImageOff className="size-4" />
            </div>
          )}
        </Link>
      </td>
      <td className="min-w-0 grow basis-[calc(100%-10rem)] md:max-w-72 md:px-2 md:py-2">
        <Link href={editHref} className="text-base font-medium hover:underline md:text-sm">
          {p.name}
        </Link>
        <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
          {details && <span>{details}</span>}
          {p.ageRestricted && <Badge variant="outline">+18</Badge>}
          {!p.imageUrl && p.active && <span className="text-amber-600 dark:text-amber-500">Sin foto</span>}
        </div>
      </td>
      <td className="hidden px-2 py-2 md:table-cell">
        <div className="flex flex-wrap gap-1">
          {sectionName ? (
            <Badge variant="secondary">
              {sectionName}
              {sectionHidden && " (oculta)"}
            </Badge>
          ) : (
            <span className="text-xs text-muted-foreground">Sin sección</span>
          )}
          {typeName && <Badge variant="outline">{typeName}</Badge>}
        </div>
      </td>
      <td className="max-md:order-1 md:px-2 md:py-2">
        {p.variants.length > 0 || !editable || !p.active ? (
          <span className="tabular-nums">
            {p.variants.length > 0 ? `desde ${formatARS(p.fromPriceMinor)}` : formatARS(p.priceMinor)}
          </span>
        ) : (
          <PriceInput
            key={p.priceMinor}
            name={p.name}
            priceMinor={p.priceMinor}
            onSave={(minor) => quick({ id: p.id, priceMinor: minor }, () => setProductPrice(merchantId, p.id, minor))}
          />
        )}
      </td>
      {editable && (
        <td className={cn("text-center md:px-2 md:py-2", !p.active && "max-md:hidden")}>
          {p.active && (
            <Switch
              checked={p.available}
              disabled={busy}
              label={p.available ? `Pausar ${p.name}` : `Reanudar ${p.name}`}
              onChange={() => quick({ id: p.id, available: !p.available }, () => toggleAvailability(merchantId, p.id, !p.available))}
            />
          )}
        </td>
      )}
      {editable && (
        <td className="max-md:order-2 max-md:ml-auto md:px-2 md:py-2">
          <div className="flex justify-end gap-0.5">
            {p.active ? (
              <>
                <Link
                  href={editHref}
                  className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
                  aria-label={`Editar ${p.name}`}
                  title="Editar"
                >
                  <Pencil />
                </Link>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={busy}
                  aria-label={`Duplicar ${p.name}`}
                  title="Duplicar"
                  onClick={() => run(() => duplicateProduct(merchantId, p.id))}
                >
                  <Copy />
                </Button>
                <ConfirmButton
                  icon
                  disabled={busy}
                  label={<Trash2 />}
                  ariaLabel={`Eliminar ${p.name}`}
                  confirmLabel="¿Eliminar?"
                  onConfirm={() => run(() => bulkProducts(merchantId, [p.id], "archive"))}
                />
              </>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => run(() => bulkProducts(merchantId, [p.id], "restore"))}
              >
                <Undo2 /> Restaurar
              </Button>
            )}
          </div>
        </td>
      )}
    </tr>
  );
}

/** Precio editable en la fila: se guarda al salir del campo o con Enter; Escape lo deshace. */
function PriceInput({ name, priceMinor, onSave }: { name: string; priceMinor: number; onSave: (minor: number) => void }) {
  const initial = minorToPesosInput(priceMinor);
  const [value, setValue] = useState(initial);
  const parsed = parsePesosToMinor(value);
  const invalid = parsed === undefined || Number.isNaN(parsed);

  const commit = () => {
    if (invalid) return setValue(initial);
    if (parsed !== priceMinor) onSave(parsed);
  };

  return (
    <div className="relative w-32">
      <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground">$</span>
      <Input
        inputMode="decimal"
        value={value}
        aria-label={`Precio de ${name}`}
        aria-invalid={invalid || undefined}
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            setValue(initial);
            requestAnimationFrame(() => (e.target as HTMLInputElement).blur());
          }
        }}
        className="pl-6 tabular-nums"
      />
    </div>
  );
}

function Checkbox({
  checked,
  indeterminate = false,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  indeterminate?: boolean;
  onChange: () => void;
  label: string;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      onChange={onChange}
      aria-label={label}
      disabled={disabled}
      className="size-4 cursor-pointer accent-foreground align-middle pointer-coarse:size-6"
    />
  );
}

function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={checked ? "A la venta · tocá para pausar" : "Pausado · tocá para reanudar"}
      disabled={disabled}
      onClick={onChange}
      className={cn(
        "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors after:absolute after:-inset-3 disabled:opacity-50 pointer-coarse:h-7 pointer-coarse:w-12",
        checked ? "bg-emerald-600" : "bg-muted-foreground/30",
      )}
    >
      <span
        className={cn(
          "inline-block size-4 rounded-full bg-white shadow transition-transform pointer-coarse:size-6",
          checked ? "translate-x-4.5 pointer-coarse:translate-x-5.5" : "translate-x-0.5",
        )}
      />
    </button>
  );
}

/** Dos toques para eliminar: el primero pide confirmación y se desarma solo a los 3 segundos. */
function ConfirmButton({
  label,
  confirmLabel,
  ariaLabel,
  onConfirm,
  disabled,
  icon = false,
}: {
  label: React.ReactNode;
  confirmLabel: string;
  ariaLabel?: string;
  onConfirm: () => void;
  disabled?: boolean;
  icon?: boolean;
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(t);
  }, [armed]);
  return armed ? (
    <Button
      size="sm"
      variant="destructive"
      disabled={disabled}
      onClick={() => {
        setArmed(false);
        onConfirm();
      }}
    >
      {confirmLabel}
    </Button>
  ) : (
    <Button
      size={icon ? "icon-sm" : "sm"}
      variant={icon ? "ghost" : "outline"}
      disabled={disabled}
      aria-label={ariaLabel}
      title={icon ? "Eliminar" : undefined}
      onClick={() => setArmed(true)}
      className={icon ? "text-muted-foreground hover:text-destructive" : undefined}
    >
      {label}
    </Button>
  );
}
