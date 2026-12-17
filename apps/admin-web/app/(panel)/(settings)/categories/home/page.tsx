import Link from "next/link";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { adminCall } from "@/lib/api";
import { cn } from "@/lib/utils";

export default function HomeCategoriesPage() {
  return (
    <>
      <PageHeader title="Categorías del inicio" description="Elegí qué aparece en la app de clientes y en qué orden. Editá una categoría para cambiar su nombre o posición; dejá la posición vacía para ocultarla del inicio." />
      <Suspense fallback={<TableSkeleton />}><Categories /></Suspense>
    </>
  );
}

async function Categories() {
  const categories = await adminCall((api) => api.GET("/v1/admin/categories"));
  const byId = new Map(categories.map((category) => [category.id, category]));
  const visible = (id: string) => {
    let current = byId.get(id);
    for (let depth = 0; current && depth < 50; depth++) {
      if (!current.active) return false;
      if (!current.parentId) return true;
      current = byId.get(current.parentId);
    }
    return false;
  };
  const ordered = [...categories].sort((a, b) => (a.featuredOrder ?? Infinity) - (b.featuredOrder ?? Infinity) || a.name.localeCompare(b.name, "es") || a.id.localeCompare(b.id));
  const shown = ordered.filter((category) => category.featuredOrder !== null && visible(category.id));
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap gap-2">
        <Link href="/categories" className={cn(buttonVariants({ variant: "outline" }))}>Todas las categorías</Link>
        <Link href="/categories/new?kind=PRODUCT" className={cn(buttonVariants({ variant: "outline" }))}>Nueva categoría de producto</Link>
        <Link href="/categories/new?kind=MERCHANT" className={cn(buttonVariants({ variant: "outline" }))}>Nuevo rubro</Link>
      </div>
      <Card>
        <CardContent className="grid gap-3 py-4">
          <h2 className="font-semibold">Así se ordena la fila</h2>
          <div className="flex flex-wrap gap-2" aria-label="Vista previa de categorías del inicio">
            <span className="rounded-full bg-primary px-3 py-1 text-sm text-primary-foreground">Todo</span>
            {shown.map((category) => <Link key={category.id} href={`/categories/${category.id}`} className="rounded-full bg-muted px-3 py-1 text-sm hover:bg-accent">{category.name}</Link>)}
          </div>
          <p className="text-sm text-muted-foreground">«Todo» siempre aparece primero y quita el filtro. Las posiciones mezclan tipos de comida y rubros. Ocultar una categoría del inicio no la elimina del catálogo.</p>
        </CardContent>
      </Card>
      <Card>
        <CardContent>
          <Table>
            <TableHeader><TableRow><TableHead>Nombre</TableHead><TableHead>Tipo</TableHead><TableHead>Posición</TableHead><TableHead>En el inicio</TableHead><TableHead><span className="sr-only">Acciones</span></TableHead></TableRow></TableHeader>
            <TableBody>
              {ordered.map((category) => (
                <TableRow key={category.id}>
                  <TableCell className="font-medium">{category.name}</TableCell>
                  <TableCell>{category.kind === "PRODUCT" ? "Producto" : "Rubro"}</TableCell>
                  <TableCell className="tabular-nums">{category.featuredOrder ?? "—"}</TableCell>
                  <TableCell>{!visible(category.id) ? "Oculta: categoría o padre inactivo" : category.featuredOrder === null ? "Oculta" : "Visible"}</TableCell>
                  <TableCell><Link href={`/categories/${category.id}`} className="underline underline-offset-4" aria-label={`Editar ${category.name}`}>Editar</Link></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
