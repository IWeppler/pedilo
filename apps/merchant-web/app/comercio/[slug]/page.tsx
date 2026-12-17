import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { formatARSWhole, offerUnitPrice, thumbnailUrl } from "@pedilo/domain";
import { ArrowDown, Bike, Clock3, MapPin, Store } from "lucide-react";

import { ShareStore } from "./share-store";
import { getPublicStore } from "@/lib/public-store";

type StoreMenu = NonNullable<Awaited<ReturnType<typeof getPublicStore>>>;
type StoreProduct = StoreMenu["sections"][number]["products"][number];
type StoreOffer = StoreMenu["offers"][number];

const DAY_NAMES = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];

function siteOrigin(): URL | null {
  const configured = process.env.SITE_URL ?? (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : null);
  if (!configured) return null;
  try {
    return new URL(configured.startsWith("http") ? configured : `https://${configured}`);
  } catch {
    return null;
  }
}

function absoluteImage(value: string | null, origin: URL | null): string | undefined {
  if (!value) return undefined;
  try {
    return new URL(value, origin ?? undefined).toString();
  } catch {
    return undefined;
  }
}

export async function generateMetadata({ params }: PageProps<"/comercio/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const store = await getPublicStore(slug);
  if (!store) return { title: "Comercio no encontrado · Voyya", robots: { index: false, follow: false } };

  const origin = siteOrigin();
  const path = `/comercio/${encodeURIComponent(slug)}`;
  const shareImage = absoluteImage(store.merchant.coverUrl ?? store.merchant.logoUrl, origin);
  const description = `Consultá la carta, los horarios y las formas de entrega de ${store.merchant.displayName}.`;

  return {
    metadataBase: origin ?? undefined,
    title: `${store.merchant.displayName} · Voyya`,
    description,
    alternates: origin ? { canonical: new URL(path, origin) } : undefined,
    openGraph: {
      title: store.merchant.displayName,
      description,
      type: "website",
      url: origin ? new URL(path, origin) : undefined,
      images: shareImage ? [{ url: shareImage, alt: store.merchant.displayName }] : undefined,
    },
    twitter: {
      card: shareImage ? "summary_large_image" : "summary",
      title: store.merchant.displayName,
      description,
      images: shareImage ? [shareImage] : undefined,
    },
  };
}

// La página queda síncrona: la carta se lee dentro de <Suspense> (cacheComponents).
export default function PublicStorePage({ params }: PageProps<"/comercio/[slug]">) {
  return (
    <Suspense fallback={<main className="min-h-screen bg-[var(--pedilo-background)]" aria-busy="true" />}>
      <PublicStore params={params} />
    </Suspense>
  );
}

async function PublicStore({ params }: { params: PageProps<"/comercio/[slug]">["params"] }) {
  const { slug } = await params;
  const store = await getPublicStore(slug);
  if (!store) notFound();

  const branch = store.merchant.branches[0] ?? null;
  const productCount = store.sections.reduce((count, section) => count + section.products.length, 0);

  return (
    <main className="min-h-screen bg-[var(--pedilo-background)] text-[var(--pedilo-text)]">
      <div className="mx-auto max-w-6xl px-4 pb-16 sm:px-6 lg:px-8">
        <header className="flex h-[76px] items-center justify-between">
          <div aria-label="Voyya" className="inline-flex items-center gap-2 font-black tracking-tight">
            <span className="grid size-8 place-items-center rounded-xl bg-[var(--pedilo-accent)] text-sm text-white">v</span>
            <span className="text-xl">voyya</span>
          </div>
          <ShareStore name={store.merchant.displayName} />
        </header>

        <section className="grid overflow-hidden rounded-[26px] border border-[var(--pedilo-border)] bg-white shadow-[0_16px_50px_rgba(21,21,21,0.06)] lg:grid-cols-[1.2fr_0.8fr]">
          <div className="relative min-h-[245px] bg-[var(--pedilo-surface)] sm:min-h-[330px] lg:min-h-[390px]">
            {store.merchant.coverUrl ? (
              <Image
                src={store.merchant.coverUrl}
                alt={`Portada de ${store.merchant.displayName}`}
                fill
                priority
                unoptimized
                sizes="(min-width: 1024px) 60vw, 100vw"
                className="object-cover"
              />
            ) : (
              <div className="absolute inset-0 grid place-items-center bg-[var(--pedilo-accent-soft)]">
                {store.merchant.logoUrl ? (
                  <div className="relative size-32 overflow-hidden rounded-[28px] border-4 border-white bg-white shadow-xl sm:size-40">
                    <Image src={thumbnailUrl(store.merchant.logoUrl)} alt={`Logo de ${store.merchant.displayName}`} fill unoptimized sizes="160px" className="object-cover" />
                  </div>
                ) : (
                  <span className="text-8xl font-black tracking-tighter text-[var(--pedilo-accent)]" aria-hidden="true">
                    {store.merchant.displayName.slice(0, 1).toLocaleUpperCase("es-AR")}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-col justify-center p-6 sm:p-9">
            {store.merchant.logoUrl && store.merchant.coverUrl && (
              <div className="relative mb-5 size-[68px] overflow-hidden rounded-2xl border border-[var(--pedilo-border)] bg-white">
                <Image src={thumbnailUrl(store.merchant.logoUrl)} alt={`Logo de ${store.merchant.displayName}`} fill unoptimized sizes="68px" className="object-cover" />
              </div>
            )}
            <div className="mb-3 flex flex-wrap items-center gap-2">
              {branch && (
                <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${branch.openNow && !store.merchant.paused ? "bg-[var(--pedilo-success-bg)] text-[var(--pedilo-success)]" : "bg-[var(--pedilo-surface)] text-[var(--pedilo-muted)]"}`}>
                  <span className={`size-1.5 rounded-full ${branch.openNow && !store.merchant.paused ? "bg-[var(--pedilo-success)]" : "bg-current"}`} />
                  {store.merchant.paused ? "Pausado por el comercio" : branch.openNow ? "Abierto ahora" : "Cerrado ahora"}
                </span>
              )}
              {store.merchant.delayMinutes != null && store.merchant.delayMinutes > 0 && (
                <span className="rounded-full bg-[var(--pedilo-accent-soft)] px-3 py-1 text-xs font-bold text-[var(--pedilo-accent)]">Con demora</span>
              )}
            </div>
            <h1 className="text-3xl font-black leading-[1.06] tracking-tight sm:text-4xl">{store.merchant.displayName}</h1>
            {branch && <p className="mt-3 flex items-start gap-2 text-sm leading-6 text-[var(--pedilo-muted)]"><MapPin className="mt-1 shrink-0" size={16} />{branch.addressLine}{branch.addressNotes ? ` · ${branch.addressNotes}` : ""}</p>}
            <p className="mt-3 text-sm text-[var(--pedilo-muted)]">{productCount} {productCount === 1 ? "producto en la carta" : "productos en la carta"}</p>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Link href="#carta" className="inline-flex h-12 items-center gap-2 rounded-full bg-[var(--pedilo-accent)] px-5 text-sm font-bold text-white transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--pedilo-accent)]">
                Ver la carta <ArrowDown size={16} aria-hidden="true" />
              </Link>
              {store.merchant.prepMinutes != null && <span className="inline-flex items-center gap-1.5 text-sm text-[var(--pedilo-muted)]"><Clock3 size={16} />{store.merchant.prepMinutes} min aprox.</span>}
            </div>
          </div>
        </section>

        {branch && <StoreFacts branch={branch} />}

        {store.offers.length > 0 && (
          <section aria-label="Promociones" className="mt-8 grid gap-3 sm:grid-cols-2">
            {store.offers.map((offer) => (
              <article key={offer.id} className="flex items-center gap-4 rounded-2xl bg-[var(--pedilo-accent-soft)] p-4 sm:p-5">
                <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-white text-xs font-black text-[var(--pedilo-accent)]">{offer.label}</span>
                <div className="min-w-0">
                  <h2 className="font-bold leading-snug">{offer.title}</h2>
                  <p className="mt-1 text-sm text-[var(--pedilo-muted)]">
                    {offer.productIds ? "En productos seleccionados" : "En toda la carta"}
                    {offer.minSubtotalMinor > 0 ? ` · desde ${formatARSWhole(offer.minSubtotalMinor)}` : ""}
                  </p>
                </div>
              </article>
            ))}
          </section>
        )}

        <section id="carta" className="scroll-mt-4 pt-12 sm:pt-16">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-sm font-bold text-[var(--pedilo-accent)]">Lo que hay hoy</p>
              <h2 className="mt-1 text-3xl font-black tracking-tight">La carta</h2>
            </div>
            <p className="text-sm text-[var(--pedilo-muted)]">Los precios pueden cambiar al hacer el pedido.</p>
          </div>

          {store.sections.length > 1 && (
            <nav aria-label="Secciones de la carta" className="sticky top-0 z-10 -mx-4 mb-6 flex gap-2 overflow-x-auto border-y border-[var(--pedilo-border)] bg-white/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
              {store.sections.map((section, index) => {
                const id = sectionId(section.id, index);
                return <a key={id} href={`#${id}`} className="shrink-0 rounded-full bg-[var(--pedilo-surface)] px-4 py-2 text-sm font-semibold text-[var(--pedilo-text)] transition-colors hover:bg-[var(--pedilo-accent-soft)] hover:text-[var(--pedilo-accent)]">{section.name}</a>;
              })}
            </nav>
          )}

          {store.sections.length > 0 ? (
            <div className="space-y-10">
              {store.sections.map((section, index) => (
                <section key={sectionId(section.id, index)} id={sectionId(section.id, index)} className="scroll-mt-20">
                  <h3 className="mb-4 border-b border-[var(--pedilo-border)] pb-3 text-xl font-extrabold tracking-tight">{section.name}</h3>
                  {section.products.length > 0 ? (
                    <div className="grid gap-3 lg:grid-cols-2">
                      {section.products.map((product) => <ProductRow key={product.id} product={product} offers={store.offers} />)}
                    </div>
                  ) : <p className="text-sm text-[var(--pedilo-muted)]">Todavía no hay productos en esta sección.</p>}
                </section>
              ))}
            </div>
          ) : (
            <p className="rounded-2xl bg-[var(--pedilo-surface)] p-6 text-[var(--pedilo-muted)]">Este comercio todavía no publicó su carta.</p>
          )}
        </section>

        <footer className="mt-16 border-t border-[var(--pedilo-border)] py-6 text-center text-xs text-[var(--pedilo-muted)]">
          Carta de {store.merchant.displayName} · Voyya
        </footer>
      </div>
    </main>
  );
}

function sectionId(id: string | null, index: number) {
  return `carta-${id ?? index}`;
}

function StoreFacts({ branch }: { branch: StoreMenu["merchant"]["branches"][number] }) {
  const fees = branch.zones.map((zone) => zone.feeMinor);
  const minimumOrders = branch.zones.map((zone) => zone.minOrderMinor).filter((amount) => amount > 0);
  const days = branch.hours.reduce<Record<number, string[]>>((byDay, range) => {
    (byDay[range.weekday] ??= []).push(`${range.opensAt}–${range.closesAt}`);
    return byDay;
  }, {});

  return (
    <section aria-label="Información del comercio" className="mt-4 grid gap-px overflow-hidden rounded-2xl border border-[var(--pedilo-border)] bg-[var(--pedilo-border)] sm:grid-cols-2 lg:grid-cols-4">
      {branch.acceptsDelivery && <Fact icon={<Bike size={17} />} label="Envío" value={fees.length ? (Math.min(...fees) === 0 ? "Gratis" : `desde ${formatARSWhole(Math.min(...fees))}`) : "Disponible"} />}
      {branch.acceptsPickup && <Fact icon={<Store size={17} />} label="Retiro" value="En el local" />}
      {minimumOrders.length > 0 && <Fact icon={<span className="text-sm font-black">$</span>} label="Pedido mínimo" value={`desde ${formatARSWhole(Math.min(...minimumOrders))}`} />}
      <details className="group bg-white p-4 sm:col-span-2 lg:col-span-1">
        <summary className="flex cursor-pointer list-none items-center gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[var(--pedilo-surface)] text-[var(--pedilo-muted)]"><Clock3 size={17} /></span>
          <span><span className="block text-xs text-[var(--pedilo-muted)]">Horarios</span><span className="block text-sm font-bold">Ver días y horas</span></span>
        </summary>
        <dl className="mt-4 grid gap-2 border-t border-[var(--pedilo-border)] pt-3 text-xs">
          {Object.entries(days).sort(([a], [b]) => Number(a) - Number(b)).map(([day, ranges]) => (
            <div key={day} className="flex justify-between gap-3"><dt className="text-[var(--pedilo-muted)]">{DAY_NAMES[Number(day)]}</dt><dd className="font-semibold">{ranges.join(", ")}</dd></div>
          ))}
        </dl>
      </details>
    </section>
  );
}

function Fact({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="flex items-center gap-3 bg-white p-4">
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[var(--pedilo-surface)] text-[var(--pedilo-muted)]">{icon}</span>
      <span className="min-w-0"><span className="block text-xs text-[var(--pedilo-muted)]">{label}</span><span className="block truncate text-sm font-bold">{value}</span></span>
    </div>
  );
}

function ProductRow({ product, offers }: { product: StoreProduct; offers: StoreOffer[] }) {
  const base = product.variants.length ? product.fromPriceMinor : product.priceMinor;
  const salePrices = offers.map((offer) => offerUnitPrice(offer, product.id, base)).filter((price): price is number => price !== null);
  const price = salePrices.length ? Math.min(...salePrices) : base;
  const prefix = product.variants.length ? "desde " : "";

  return (
    <article className={`grid min-h-[148px] grid-cols-[1fr_112px] gap-4 overflow-hidden rounded-2xl border border-[var(--pedilo-border)] bg-white p-4 transition-colors hover:border-[color-mix(in_oklch,var(--pedilo-accent),white_45%)] sm:grid-cols-[1fr_132px] ${product.available ? "" : "opacity-65"}`}>
      <div className="flex min-w-0 flex-col items-start">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="font-bold leading-snug">{product.name}</h4>
          {product.ageRestricted && <span className="rounded-full bg-[var(--pedilo-surface)] px-2 py-0.5 text-[10px] font-bold text-[var(--pedilo-muted)]">+18</span>}
          {!product.available && <span className="rounded-full bg-[var(--pedilo-surface)] px-2 py-0.5 text-[10px] font-bold text-[var(--pedilo-muted)]">Pausado</span>}
        </div>
        {product.description && <p className="mt-1 line-clamp-2 text-sm leading-5 text-[var(--pedilo-muted)]">{product.description}</p>}
        {product.comboItems.length > 0 && !product.description && <p className="mt-1 line-clamp-2 text-sm leading-5 text-[var(--pedilo-muted)]">{product.comboItems.map((item) => `${item.quantity}× ${item.name}`).join(" · ")}</p>}
        <p className="mt-auto pt-3 font-extrabold tabular-nums text-[var(--pedilo-text)]">
          {prefix}{formatARSWhole(price)}{salePrices.length > 0 && price < base && <span className="ml-2 text-xs font-medium text-[var(--pedilo-muted)] line-through">{formatARSWhole(base)}</span>}
        </p>
      </div>
      <div className="relative min-h-[116px] overflow-hidden rounded-xl bg-[var(--pedilo-surface)]">
        {product.imageUrl ? <Image src={thumbnailUrl(product.imageUrl)} alt={product.name} fill unoptimized sizes="132px" className="object-cover" /> : <div className="absolute inset-0 grid place-items-center text-4xl font-black text-[var(--pedilo-accent)]" aria-hidden="true">{product.name.slice(0, 1).toLocaleUpperCase("es-AR")}</div>}
      </div>
    </article>
  );
}
