"use client";

import type { MasterCatalogItem } from "@pedilo/api-client";
import { Loader2, PackageSearch, Search } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { Input } from "@/components/ui/input";

export type SearchFn = (q: string) => Promise<{ items: MasterCatalogItem[] } | { error: string }>;

/** Producto que el comercio ya tiene con ese código (para no cargarlo dos veces). */
export interface KnownProduct {
  id: string;
  name: string;
  barcode: string | null;
}

const isBarcode = (q: string) => /^\d{8,14}$/.test(q.trim());
/** Mismo código aunque uno venga con ceros a la izquierda (UPC-A / EAN-13 / GTIN-14). */
const sameCode = (a: string, b: string) => a.replace(/^0+/, "") === b.replace(/^0+/, "");

/**
 * Buscar en el catálogo de Pedilo (ADR 0042) al cargar un producto: por nombre, o por código
 * (un lector de códigos tipea los dígitos y Enter). Elegir una ficha completa el formulario.
 */
export function CatalogPicker({
  search,
  onPick,
  onMissingCode,
  known,
  menuHref,
}: {
  search: SearchFn;
  onPick: (item: MasterCatalogItem) => void;
  /** Escaneó un código que no está en el catálogo: igual se usa como código del producto. */
  onMissingCode: (code: string) => void;
  known: KnownProduct[];
  /** `/m/{id}/menu`: para abrir el producto que ya tiene. */
  menuHref: string;
}) {
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<MasterCatalogItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [picked, setPicked] = useState<MasterCatalogItem | null>(null);
  // Solo vale la última respuesta: las anteriores pueden llegar tarde.
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  async function run(q: string, autoPick: boolean) {
    const id = ++seq.current;
    setLoading(true);
    setError(null);
    const res = await search(q).catch(() => ({ error: "No se pudo buscar. Probá de nuevo." }));
    if (id !== seq.current) return;
    setLoading(false);
    if ("error" in res) {
      setError(res.error);
      setItems(null);
      return;
    }
    // Escaneado y encontrado: se completa solo (salvo que ya lo tenga cargado).
    const only = res.items.length === 1 ? res.items[0] : undefined;
    if (autoPick && only && !knownFor(only)) {
      pick(only);
      return;
    }
    if (autoPick && res.items.length === 0) onMissingCode(q);
    setItems(res.items);
  }

  function schedule(q: string) {
    if (timer.current) clearTimeout(timer.current);
    const t = q.trim();
    if (t.length < 3 || isBarcode(t)) {
      // Los códigos se buscan con Enter (o al completar 13 dígitos): no a medio tipear.
      if (t.length === 13 && isBarcode(t)) void run(t, true);
      else if (t.length < 3) {
        seq.current++;
        setItems(null);
        setLoading(false);
      }
      return;
    }
    timer.current = setTimeout(() => void run(t, false), 350);
  }

  function pick(item: MasterCatalogItem) {
    setPicked(item);
    setItems(null);
    setQuery("");
    onPick(item);
  }

  const knownFor = (item: MasterCatalogItem) => known.find((k) => k.barcode && sameCode(k.barcode, item.barcode));

  return (
    <div className="grid gap-2">
      <label htmlFor="catalog-search" className="text-sm font-medium">
        Buscar en el catálogo de Pedilo
      </label>
      <div className="relative max-w-xl">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input
          id="catalog-search"
          value={query}
          autoFocus
          autoComplete="off"
          placeholder="Nombre o código de barras (podés escanearlo)"
          className="pl-8"
          aria-describedby="catalog-search-hint"
          onChange={(e) => {
            setQuery(e.target.value);
            schedule(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            // Enter no envía el formulario: busca (los lectores de código mandan Enter al final).
            e.preventDefault();
            const t = query.trim();
            if (timer.current) clearTimeout(timer.current);
            if (t.length >= 2) void run(t, isBarcode(t));
          }}
        />
        {loading && <Loader2 className="absolute top-1/2 right-2.5 size-4 -translate-y-1/2 animate-spin text-muted-foreground" aria-label="Buscando" />}
      </div>
      <p id="catalog-search-hint" className="text-sm text-muted-foreground">
        {picked
          ? `Completamos los datos con «${picked.name}». Revisalos y poné tu precio.`
          : "Si lo encontrás, se completan el nombre, el código y la foto. Si no, cargalo a mano abajo."}
      </p>

      {error && <p className="text-sm text-destructive">{error}</p>}

      {items && items.length === 0 && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <PackageSearch className="size-4" aria-hidden /> No está en el catálogo. Cargalo a mano abajo (si era un código, ya lo pusimos).
        </p>
      )}

      {items && items.length > 0 && (
        <ul className="grid max-w-xl divide-y rounded-lg border" aria-label="Resultados del catálogo">
          {items.map((item) => {
            const mine = knownFor(item);
            const detail = [item.brand, item.presentation, item.category?.name].filter(Boolean).join(" · ");
            return (
              <li key={item.gtin14} className="flex items-center gap-3 p-2">
                <span className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-white">
                  {item.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- sugerencia externa, solo vista previa
                    <img src={item.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-full object-contain" />
                  ) : (
                    <PackageSearch className="size-4 text-muted-foreground" aria-hidden />
                  )}
                </span>
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="truncate text-sm font-medium">{item.name}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {detail ? `${detail} · ` : ""}
                    {item.barcode}
                  </span>
                </span>
                {mine ? (
                  <Link href={`${menuHref}/products/${mine.id}`} className="shrink-0 text-sm font-medium text-primary underline-offset-4 hover:underline">
                    Ya lo tenés: abrir
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={() => pick(item)}
                    className="shrink-0 rounded-md border px-2.5 py-1 text-sm font-medium hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                  >
                    Usar
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
