import { formatARS } from "@pedilo/domain";

import { SortableTable } from "@/components/sortable-table";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { merchantCall } from "@/lib/api";

import { Kpi, KpiRow, num, Section, type TabProps, formatDay } from "./parts";

export async function ProductsTab({ merchantId, query, toolbar }: TabProps) {
  const r = await merchantCall(
    (api) => api.GET("/v1/merchants/{merchantId}/reports/products", { params: { path: { merchantId }, query } }),
    { notFoundOn404: true },
  );
  const units = r.products.reduce((s, p) => s + p.units, 0);
  const sales = r.products.reduce((s, p) => s + p.salesMinor, 0);
  const rows = r.products.map((p, i) => ({ key: p.productId ?? `n${i}`, ...p, section: p.section ?? "Sin sección", share: sales > 0 ? p.salesMinor / sales : null }));
  const byUnitsAsc = [...r.products].sort((a, b) => a.units - b.units).slice(0, 5);
  const topRevenue = [...r.products].sort((a, b) => b.salesMinor - a.salesMinor)[0];

  return (
    <>
      {toolbar(r)}
      <p className="text-sm text-muted-foreground">Productos de los pedidos entregados o retirados. Facturación = precio de los productos con sus opciones, antes de descuentos.</p>

      <KpiRow>
        <Kpi label="Unidades vendidas" value={num(units)} hint={`${num(r.products.length)} productos distintos`} />
        <Kpi label="Más vendido" value={r.products[0]?.name ?? "—"} hint={r.products[0] ? `${num(r.products[0].units)} unidades` : "Sin ventas en el período"} />
        <Kpi label="Más facturó" value={topRevenue?.name ?? "—"} hint={topRevenue ? formatARS(topRevenue.salesMinor) : "Sin ventas en el período"} />
        <Kpi label="Sin ventas" value={num(r.unsold.length)} hint="Productos activos del catálogo que no se vendieron" />
      </KpiRow>

      <Section title="Productos" description="Tocá un encabezado para ordenar: por unidades, por facturación o al revés para ver los menos vendidos.">
        <SortableTable
          rowKey="key"
          initialSort="units"
          empty="Sin ventas en el período."
          columns={[
            { key: "name", label: "Producto", kind: "text" },
            { key: "section", label: "Sección", kind: "text", className: "hidden md:table-cell" },
            { key: "units", label: "Unidades", kind: "number" },
            { key: "salesMinor", label: "Facturación", kind: "money" },
            { key: "share", label: "%", kind: "percent", className: "hidden sm:table-cell" },
            { key: "orders", label: "Pedidos", kind: "number", className: "hidden lg:table-cell" },
          ]}
          rows={rows}
        />
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Secciones más populares" description="Según la sección del catálogo en la que está hoy cada producto.">
          <SortableTable
            rowKey="name"
            initialSort="salesMinor"
            empty="Sin ventas en el período."
            columns={[
              { key: "name", label: "Sección", kind: "text" },
              { key: "units", label: "Unidades", kind: "number" },
              { key: "salesMinor", label: "Facturación", kind: "money" },
            ]}
            rows={r.sections}
          />
        </Section>

        <Section title="Menos vendidos" description="Los 5 con menos unidades entre los que se vendieron, y los que no se vendieron nada.">
          {r.products.length === 0 && r.unsold.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Sin datos.</p>
          ) : (
            <ul className="grid gap-1.5 text-sm">
              {byUnitsAsc.map((p) => (
                <li key={p.productId ?? p.name} className="flex justify-between gap-3">
                  <span>{p.name}</span>
                  <span className="text-muted-foreground tabular-nums">{p.units === 1 ? "1 unidad" : `${num(p.units)} unidades`}</span>
                </li>
              ))}
              {r.unsold.slice(0, 10).map((p) => (
                <li key={p.productId} className="flex justify-between gap-3">
                  <span>{p.name}</span>
                  <span className="text-muted-foreground">Sin ventas</span>
                </li>
              ))}
              {r.unsold.length > 10 && <li className="text-muted-foreground">Y {num(r.unsold.length - 10)} más sin ventas.</li>}
            </ul>
          )}
        </Section>
      </div>

      <Section title="Evolución por semana" description="Unidades por semana (de lunes a domingo) de los 5 productos que más facturaron.">
        {r.trend.products.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Sin ventas en el período.</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Producto</TableHead>
                  {r.trend.weeks.map((w) => (
                    <TableHead key={w} className="text-right">
                      {formatDay(w)}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {r.trend.products.map((p) => (
                  <TableRow key={p.productId ?? p.name}>
                    <TableCell className="font-medium">{p.name}</TableCell>
                    {p.units.map((u, i) => (
                      <TableCell key={r.trend.weeks[i]} className="text-right tabular-nums">
                        {u === 0 ? "—" : num(u)}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Section>
    </>
  );
}
