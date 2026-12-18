"use client";

import type { MenuProduct, MenuSection, ProductBody } from "@pedilo/api-client";
import { type FormState, initialFormState, minorToPesosInput, parsePesosToMinor } from "@pedilo/web-utils";
import { ChevronDown, ImagePlus, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import posthog from "posthog-js";
import { startTransition, useActionState, useRef, useState } from "react";

import { CatalogPicker, type KnownProduct, type SearchFn } from "@/components/catalog-picker";
import { NativeSelect } from "@/components/native-select";
import { ProductTypeCombobox, type TypeOption } from "@/components/product-type-combobox";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PHOTO_TOO_HEAVY, shrinkPhoto } from "@/lib/shrink-photo";

// Estado editable: precios como texto (lo que tipea el comercio, en pesos) y una `key` local por fila.
interface VariantRow {
  key: string;
  id?: string;
  name: string;
  price: string;
  available: boolean;
}
interface OptionRow {
  key: string;
  id?: string;
  name: string;
  price: string;
  maxQuantity: number;
  available: boolean;
}
interface GroupRow {
  key: string;
  id?: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  options: OptionRow[];
}
interface Draft {
  name: string;
  description: string;
  sectionId: string;
  /** Tipo de producto (categoría global): con eso aparece en los filtros de la app (ADR 0027). */
  categoryId: string;
  price: string;
  available: boolean;
  /** Solo mayores de 18 (alcohol, ADR 0037). */
  ageRestricted: boolean;
  active: boolean;
  /** Código de barras o código interno (ADR 0041). */
  barcode: string;
  variants: VariantRow[];
  groups: GroupRow[];
  /** Combo (ADR 0046): productos que trae. Vacío = producto común. */
  combo: Array<{ productId: string; quantity: number }>;
}

function fromProduct(p: MenuProduct | undefined, defaultSectionId: string | undefined): Draft {
  if (!p) {
    return {
      name: "",
      description: "",
      sectionId: defaultSectionId ?? "",
      categoryId: "",
      price: "",
      available: true,
      ageRestricted: false,
      active: true,
      barcode: "",
      variants: [],
      groups: [],
      combo: [],
    };
  }
  return {
    name: p.name,
    description: p.description ?? "",
    sectionId: p.sectionId ?? "",
    categoryId: p.categoryId ?? "",
    price: minorToPesosInput(p.priceMinor),
    available: p.available,
    ageRestricted: p.ageRestricted,
    active: p.active,
    barcode: p.barcode ?? "",
    variants: p.variants.map((v) => ({ key: v.id, id: v.id, name: v.name, price: minorToPesosInput(v.priceMinor), available: v.available })),
    groups: p.modifierGroups.map((g) => ({
      key: g.id,
      id: g.id,
      name: g.name,
      minSelect: g.minSelect,
      maxSelect: g.maxSelect,
      options: g.modifiers.map((m) => ({
        key: m.id,
        id: m.id,
        name: m.name,
        price: minorToPesosInput(m.priceDeltaMinor),
        maxQuantity: m.maxQuantity,
        available: m.available,
      })),
    })),
    combo: p.comboItems.map((c) => ({ productId: c.productId, quantity: c.quantity })),
  };
}

/** Convierte el borrador al body de la API. Devuelve errores de montos tipeados mal. */
function toBody(d: Draft): { body?: ProductBody; error?: string } {
  const money = (label: string, raw: string, required: boolean): number | string => {
    const v = parsePesosToMinor(raw);
    if (v === undefined) return required ? `${label}: falta el precio` : 0;
    return Number.isNaN(v) ? `${label}: monto inválido («${raw}»)` : v;
  };
  const errors: string[] = [];
  const num = (r: number | string) => (typeof r === "string" ? (errors.push(r), 0) : r);

  const hasVariants = d.variants.length > 0;
  const body: ProductBody = {
    name: d.name.trim(),
    description: d.description.trim() || null,
    sectionId: d.sectionId || null,
    categoryId: d.categoryId || null,
    // Con variantes el precio del producto no se usa: se guarda el de la primera variante como referencia.
    priceMinor: hasVariants ? 0 : num(money("Precio", d.price, true)),
    available: d.available,
    ageRestricted: d.ageRestricted,
    active: d.active,
    barcode: d.barcode.trim() || null,
    variants: d.variants.map((v) => ({
      ...(v.id && { id: v.id }),
      name: v.name.trim(),
      priceMinor: num(money(`Variante «${v.name || "sin nombre"}»`, v.price, true)),
      available: v.available,
    })),
    modifierGroups: d.groups.map((g) => ({
      ...(g.id && { id: g.id }),
      name: g.name.trim(),
      minSelect: g.minSelect,
      maxSelect: g.maxSelect,
      modifiers: g.options.map((o) => ({
        ...(o.id && { id: o.id }),
        name: o.name.trim(),
        priceDeltaMinor: num(money(`Opción «${o.name || "sin nombre"}»`, o.price, false)),
        maxQuantity: o.maxQuantity,
        available: o.available,
      })),
    })),
    comboItems: d.combo.filter((c) => c.productId),
  };
  if (hasVariants) body.priceMinor = body.variants[0]?.priceMinor ?? 0;
  return errors.length ? { error: errors.join(". ") + "." } : { body };
}

/**
 * Combo (ADR 0046): el producto trae otros del menú a precio fijo (el de arriba). Para que el cliente
 * elija algo adentro (la bebida), usá las opciones de abajo.
 */
function ComboCard({
  combo,
  choices,
  onChange,
}: {
  combo: Draft["combo"];
  choices: Array<{ id: string; name: string }>;
  onChange: (combo: Draft["combo"]) => void;
}) {
  if (combo.length === 0) {
    if (choices.length === 0) return null;
    return (
      <div>
        <Button type="button" variant="ghost" size="sm" onClick={() => onChange([{ productId: "", quantity: 1 }])}>
          <Plus /> Convertir en combo
        </Button>
      </div>
    );
  }
  const update = (i: number, patch: Partial<Draft["combo"][number]>) => onChange(combo.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const used = new Set(combo.map((c) => c.productId));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Combo</CardTitle>
        <CardDescription>
          Qué productos de tu menú trae, al precio de arriba. Si pausás alguno, el combo también se pausa. Para que el cliente elija algo
          adentro (la bebida), sumá un grupo de opciones.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {combo.map((c, i) => (
          <div key={i} className="flex flex-wrap items-end gap-2">
            <div className="grid gap-1">
              <Label htmlFor={`combo-${i}-qty`}>Cantidad</Label>
              <Input
                id={`combo-${i}-qty`}
                type="number"
                min={1}
                max={20}
                value={c.quantity}
                onChange={(e) => update(i, { quantity: Math.max(1, Math.min(20, Number(e.target.value) || 1)) })}
                className="w-20"
              />
            </div>
            <div className="grid min-w-56 flex-1 gap-1">
              <Label htmlFor={`combo-${i}-product`}>Producto</Label>
              <NativeSelect id={`combo-${i}-product`} value={c.productId} onChange={(e) => update(i, { productId: e.target.value })}>
                <option value="">Elegí un producto</option>
                {choices
                  .filter((p) => p.id === c.productId || !used.has(p.id))
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </NativeSelect>
            </div>
            <Button type="button" variant="ghost" size="icon" aria-label="Quitar del combo" onClick={() => onChange(combo.filter((_, j) => j !== i))}>
              <Trash2 />
            </Button>
          </div>
        ))}
        {combo.length < 10 && (
          <div>
            <Button type="button" variant="outline" size="sm" onClick={() => onChange([...combo, { productId: "", quantity: 1 }])}>
              <Plus /> Agregar producto
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Categoría global de producto, como la devuelve `GET /v1/categories?kind=PRODUCT`. */
export interface ProductType {
  id: string;
  parentId: string | null;
  name: string;
}

export function ProductEditor({
  action,
  sections,
  productTypes,
  product,
  defaultSectionId,
  cancelHref,
  catalog,
  comboChoices = [],
}: {
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  sections: MenuSection[];
  productTypes: ProductType[];
  product?: MenuProduct;
  defaultSectionId?: string | undefined;
  cancelHref: string;
  /** Solo al crear: buscar en el catálogo de Voyya (ADR 0042). */
  catalog?: { search: SearchFn; known: KnownProduct[] };
  /** Productos que puede traer un combo (ADR 0046): activos y que no son combos. */
  comboChoices?: Array<{ id: string; name: string }>;
}) {
  const [state, formAction, pending] = useActionState(async (prev: FormState, formData: FormData) => {
    const result = await action(prev, formData);
    if (result.saved) {
      const savedProduct = JSON.parse(String(formData.get("product"))) as ProductBody;
      posthog.capture("product_saved", {
        operation: product ? "updated" : "created",
        intent: formData.get("intent") === "another" ? "another" : "save",
        variant_count: savedProduct.variants.length,
        modifier_group_count: savedProduct.modifierGroups.length,
        combo_item_count: savedProduct.comboItems?.length ?? 0,
        has_photo: formData.has("file") || formData.has("catalogBarcode"),
      });
    }
    return result;
  }, initialFormState);
  const [draft, setDraft] = useState<Draft>(() => fromProduct(product, defaultSectionId));
  const [clientError, setClientError] = useState<string | null>(null);
  // Variantes y opciones plegadas mientras no haya ninguna: la mayoría de los productos no las usa.
  const [showMore, setShowMore] = useState(() => (product?.variants.length ?? 0) > 0 || (product?.modifierGroups.length ?? 0) > 0);
  // Foto al crear (al editar se sube aparte, con ImageUpload).
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null);
  // Foto sugerida por el catálogo: si la acepta, la API la baja al crear (nunca se enlaza la de la cadena).
  const [catalogPhoto, setCatalogPhoto] = useState<{ barcode: string; url: string } | null>(null);
  const [useCatalogPhoto, setUseCatalogPhoto] = useState(true);
  const intent = useRef<"save" | "another">("save");
  const counter = useRef(0);
  const newKey = () => `new-${++counter.current}`;

  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const setVariant = (key: string, patch: Partial<VariantRow>) =>
    setDraft((d) => ({ ...d, variants: d.variants.map((v) => (v.key === key ? { ...v, ...patch } : v)) }));
  const setGroup = (key: string, patch: Partial<GroupRow>) =>
    setDraft((d) => ({ ...d, groups: d.groups.map((g) => (g.key === key ? { ...g, ...patch } : g)) }));
  const setOption = (groupKey: string, key: string, patch: Partial<OptionRow>) =>
    setDraft((d) => ({
      ...d,
      groups: d.groups.map((g) =>
        g.key === groupKey ? { ...g, options: g.options.map((o) => (o.key === key ? { ...o, ...patch } : o)) } : g,
      ),
    }));

  const message = clientError ?? state.message;

  return (
    // onSubmit + startTransition: evita el reseteo automático de React 19 sobre un editor controlado.
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const { body, error } = toBody(draft);
        if (error || !body) {
          setClientError(error ?? "Revisá el producto.");
          return;
        }
        setClientError(null);
        const data = new FormData();
        data.set("product", JSON.stringify(body));
        data.set("intent", intent.current);
        if (photo) data.set("file", photo.file);
        else if (catalogPhoto && useCatalogPhoto) data.set("catalogBarcode", catalogPhoto.barcode);
        startTransition(() => formAction(data));
      }}
      // El panel es ancho para las tablas; un formulario tan ancho se lee mal.
      className="grid max-w-5xl gap-6"
    >
      {message && (
        <Alert variant="destructive">
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Producto</CardTitle>
        </CardHeader>
        <CardContent className="grid max-w-xl gap-4">
          {catalog && !product && (
            <CatalogPicker
              search={catalog.search}
              known={catalog.known}
              menuHref={cancelHref}
              onPick={(item) => {
                set({ name: item.name.slice(0, 80), barcode: item.barcode });
                setCatalogPhoto(item.imageUrl ? { barcode: item.barcode, url: item.imageUrl } : null);
                setUseCatalogPhoto(true);
              }}
              onMissingCode={(code) => set({ barcode: code })}
            />
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="name">Nombre</Label>
            <Input id="name" value={draft.name} onChange={(e) => set({ name: e.target.value })} required minLength={2} maxLength={80} placeholder="Pizza muzzarella" autoFocus={!product && !catalog} />
          </div>
          {!product && (
            <div className="grid gap-1.5">
              <span className="text-sm font-medium">Foto (opcional)</span>
              <label className="flex w-fit cursor-pointer items-center gap-3">
                <span className="flex size-20 items-center justify-center overflow-hidden rounded-lg border bg-muted">
                  {photo ? (
                    // eslint-disable-next-line @next/next/no-img-element -- vista previa local
                    <img src={photo.url} alt="" className="size-full object-cover" />
                  ) : catalogPhoto && useCatalogPhoto ? (
                    // eslint-disable-next-line @next/next/no-img-element -- sugerencia del catálogo, solo vista previa
                    <img src={catalogPhoto.url} alt="" referrerPolicy="no-referrer" className="size-full bg-white object-contain" />
                  ) : (
                    <ImagePlus className="size-5 text-muted-foreground" aria-hidden />
                  )}
                </span>
                <span className="text-sm text-muted-foreground">
                  {photo ? "Cambiar foto" : catalogPhoto && useCatalogPhoto ? "Usar otra foto" : "Elegir o sacar una foto"}
                </span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="sr-only"
                  onChange={async (e) => {
                    const chosen = e.target.files?.[0];
                    e.target.value = "";
                    if (!chosen) return;
                    const file = await shrinkPhoto(chosen).catch(() => null);
                    if (!file) return setClientError(PHOTO_TOO_HEAVY);
                    setClientError(null);
                    if (photo) URL.revokeObjectURL(photo.url);
                    setPhoto({ file, url: URL.createObjectURL(file) });
                  }}
                />
              </label>
              {catalogPhoto && !photo && (
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={useCatalogPhoto} onChange={(e) => setUseCatalogPhoto(e.target.checked)} className="size-4 accent-primary" />
                  Usar la foto del catálogo
                </label>
              )}
            </div>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="description">Descripción (opcional)</Label>
            <textarea
              id="description"
              value={draft.description}
              onChange={(e) => set({ description: e.target.value })}
              maxLength={500}
              rows={2}
              className="w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="sectionId">Sección</Label>
            <NativeSelect id="sectionId" value={draft.sectionId} onChange={(e) => set({ sectionId: e.target.value })}>
              <option value="">Sin sección («Otros»)</option>
              {sections.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.active ? "" : " (oculta)"}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="categoryId">Tipo de producto</Label>
            <ProductTypeCombobox
              id="categoryId"
              options={typeOptions(productTypes)}
              value={draft.categoryId}
              onChange={(categoryId) => set({ categoryId })}
              describedBy="categoryId-hint"
            />
            <p id="categoryId-hint" className="text-sm text-muted-foreground">
              Con esto tu comercio aparece cuando alguien busca «Hamburguesas», «Pizzas» o «Bebidas» en la app.
            </p>
          </div>
          {draft.variants.length === 0 ? (
            <div className="grid gap-1.5">
              <Label htmlFor="price">Precio ($)</Label>
              <Input id="price" inputMode="decimal" value={draft.price} onChange={(e) => set({ price: e.target.value })} required placeholder="9000" className="w-40" />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Con variantes, el precio lo define cada variante.</p>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="barcode">Código de barras (opcional)</Label>
            <Input
              id="barcode"
              value={draft.barcode}
              onChange={(e) => set({ barcode: e.target.value })}
              inputMode="numeric"
              maxLength={32}
              pattern="[0-9A-Za-z\-]{3,32}"
              title="Solo letras, números y guiones"
              placeholder="7790895000997"
              className="w-56"
            />
            <p className="text-sm text-muted-foreground">Con el código, después podés actualizar precios importando una planilla.</p>
          </div>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={draft.available} onChange={(e) => set({ available: e.target.checked })} className="size-4 accent-primary" />
              Disponible (si lo destildás, queda pausado)
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={draft.ageRestricted} onChange={(e) => set({ ageRestricted: e.target.checked })} className="size-4 accent-primary" />
              Solo mayores de 18 (bebidas con alcohol)
            </label>
            {product && (
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={!draft.active} onChange={(e) => set({ active: !e.target.checked })} className="size-4 accent-primary" />
                Archivado (no se muestra en el menú)
              </label>
            )}
          </div>
        </CardContent>
      </Card>

      <ComboCard
        combo={draft.combo}
        choices={comboChoices.filter((c) => c.id !== product?.id)}
        onChange={(combo) => set({ combo })}
      />

      {!showMore && (
        <div>
          <Button type="button" variant="ghost" size="sm" onClick={() => setShowMore(true)}>
            <ChevronDown /> Variantes (tamaños) y extras
          </Button>
        </div>
      )}

      {showMore && (
      <>
      <Card>
        <CardHeader>
          <CardTitle>Variantes</CardTitle>
          <CardDescription>Tamaños o presentaciones con precio propio (Chica / Grande). El cliente elige una.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          {draft.variants.map((v, i) => (
            <div key={v.key} className="flex flex-wrap items-center gap-2">
              <Input aria-label={`Variante ${i + 1}: nombre`} value={v.name} onChange={(e) => setVariant(v.key, { name: e.target.value })} required maxLength={80} placeholder="Grande" className="w-48" />
              <Input aria-label={`Variante ${i + 1}: precio`} inputMode="decimal" value={v.price} onChange={(e) => setVariant(v.key, { price: e.target.value })} required placeholder="Precio" className="w-32" />
              <label className="flex items-center gap-1.5 text-sm">
                <input type="checkbox" checked={v.available} onChange={(e) => setVariant(v.key, { available: e.target.checked })} className="size-4 accent-primary" />
                Disponible
              </label>
              <Button type="button" variant="ghost" size="icon-sm" aria-label={`Quitar variante ${v.name || i + 1}`} onClick={() => set({ variants: draft.variants.filter((x) => x.key !== v.key) })}>
                <Trash2 />
              </Button>
            </div>
          ))}
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                set({ variants: [...draft.variants, { key: newKey(), name: "", price: draft.variants.length === 0 ? draft.price : "", available: true }] })
              }
            >
              <Plus /> Agregar variante
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Opciones y extras</CardTitle>
          <CardDescription>
            Grupos como «Masa» (elegir 1, obligatorio) o «Extras» (opcional, hasta 3). Cada opción puede sumar un recargo.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {draft.groups.map((g, gi) => (
            <div key={g.key} className="grid gap-3 rounded-lg border p-3">
              <div className="flex flex-wrap items-end gap-2">
                <div className="grid gap-1">
                  <Label className="text-xs">Grupo</Label>
                  <Input aria-label={`Grupo ${gi + 1}: nombre`} value={g.name} onChange={(e) => setGroup(g.key, { name: e.target.value })} required maxLength={80} placeholder="Extras" className="w-48" />
                </div>
                <div className="grid gap-1">
                  <Label className="text-xs">Mínimo</Label>
                  <Input aria-label={`Grupo ${g.name || gi + 1}: mínimo`} type="number" min={0} max={50} value={g.minSelect} onChange={(e) => setGroup(g.key, { minSelect: Number(e.target.value) })} className="w-20" />
                </div>
                <div className="grid gap-1">
                  <Label className="text-xs">Máximo</Label>
                  <Input aria-label={`Grupo ${g.name || gi + 1}: máximo`} type="number" min={1} max={50} value={g.maxSelect} onChange={(e) => setGroup(g.key, { maxSelect: Number(e.target.value) })} className="w-20" />
                </div>
                <span className="pb-2 text-xs text-muted-foreground">
                  {g.minSelect > 0 ? `Obligatorio: elegir ${g.minSelect === g.maxSelect ? g.minSelect : `de ${g.minSelect} a ${g.maxSelect}`}` : `Opcional, hasta ${g.maxSelect}`}
                </span>
                <Button type="button" variant="ghost" size="icon-sm" className="ml-auto" aria-label={`Quitar grupo ${g.name || gi + 1}`} onClick={() => set({ groups: draft.groups.filter((x) => x.key !== g.key) })}>
                  <Trash2 />
                </Button>
              </div>
              {g.options.map((o, oi) => (
                <div key={o.key} className="flex flex-wrap items-center gap-2 pl-3">
                  <Input aria-label={`${g.name || "Grupo"}, opción ${oi + 1}: nombre`} value={o.name} onChange={(e) => setOption(g.key, o.key, { name: e.target.value })} required maxLength={80} placeholder="Extra queso" className="w-44" />
                  <Input aria-label={`${g.name || "Grupo"}, opción ${oi + 1}: recargo`} inputMode="decimal" value={o.price} onChange={(e) => setOption(g.key, o.key, { price: e.target.value })} placeholder="+$ 0" className="w-28" />
                  <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    Hasta
                    <Input aria-label={`${o.name || "Opción"}: cantidad máxima`} type="number" min={1} max={10} value={o.maxQuantity} onChange={(e) => setOption(g.key, o.key, { maxQuantity: Number(e.target.value) })} className="w-16" />
                  </label>
                  <label className="flex items-center gap-1.5 text-sm">
                    <input type="checkbox" checked={o.available} onChange={(e) => setOption(g.key, o.key, { available: e.target.checked })} className="size-4 accent-primary" />
                    Disponible
                  </label>
                  <Button type="button" variant="ghost" size="icon-sm" aria-label={`Quitar opción ${o.name || oi + 1}`} onClick={() => setGroup(g.key, { options: g.options.filter((x) => x.key !== o.key) })}>
                    <Trash2 />
                  </Button>
                </div>
              ))}
              <div className="pl-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setGroup(g.key, { options: [...g.options, { key: newKey(), name: "", price: "0", maxQuantity: 1, available: true }] })}
                >
                  <Plus /> Agregar opción
                </Button>
              </div>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => set({ groups: [...draft.groups, { key: newKey(), name: "", minSelect: 1, maxSelect: 1, options: [] }] })}
            >
              <Plus /> Grupo obligatorio (elegir 1)
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => set({ groups: [...draft.groups, { key: newKey(), name: "", minSelect: 0, maxSelect: 3, options: [] }] })}
            >
              <Plus /> Grupo opcional (extras)
            </Button>
          </div>
        </CardContent>
      </Card>

      </>
      )}

      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending} onClick={() => (intent.current = "save")}>
          {pending ? "Guardando…" : product ? "Guardar producto" : "Crear producto"}
        </Button>
        {!product && (
          <Button type="submit" variant="secondary" disabled={pending} onClick={() => (intent.current = "another")}>
            Crear y cargar otro
          </Button>
        )}
        <Link href={cancelHref} className={buttonVariants({ variant: "outline" })}>
          Cancelar
        </Link>
      </div>
    </form>
  );
}

/** Los tipos para el buscador: cada grupo primero «en general» y después lo de adentro. */
function typeOptions(types: ProductType[]): TypeOption[] {
  return groupTypes(types).flatMap((g): TypeOption[] =>
    g.children.length === 0
      ? [{ id: g.id, name: g.name, group: null }]
      : [{ id: g.id, name: `${g.name} (en general)`, group: g.name }, ...g.children.map((c) => ({ id: c.id, name: c.name, group: g.name }))],
  );
}

/** Grupos de primer nivel con sus categorías (dos niveles alcanzan para elegir). */
function groupTypes(types: ProductType[]): Array<ProductType & { children: ProductType[] }> {
  const roots = types.filter((t) => !t.parentId || !types.some((p) => p.id === t.parentId));
  const rootIds = new Set(roots.map((r) => r.id));
  const rootOf = (t: ProductType): string | null => {
    let current: ProductType | undefined = t;
    for (let depth = 0; current && depth < 20; depth++) {
      if (rootIds.has(current.id)) return current.id;
      current = types.find((p) => p.id === current!.parentId);
    }
    return null;
  };
  return roots.map((r) => ({ ...r, children: types.filter((t) => t.id !== r.id && rootOf(t) === r.id) }));
}
