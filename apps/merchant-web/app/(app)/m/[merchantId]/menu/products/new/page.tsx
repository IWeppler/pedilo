import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { ProductEditor } from "@/components/product-editor";
import { TableSkeleton } from "@/components/table-skeleton";
import { getProductTypes, merchantCall } from "@/lib/api";

import { saveProduct, searchMasterCatalog } from "../../actions";

type Props = PageProps<"/m/[merchantId]/menu/products/new">;

export default function NewProductPage({ params, searchParams }: Props) {
  return (
    <>
      <PageHeader title="Nuevo producto" />
      <Suspense fallback={<TableSkeleton rows={8} />}>
        <NewProduct params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function NewProduct({ params, searchParams }: Pick<Props, "params" | "searchParams">) {
  const [{ merchantId }, query] = await Promise.all([params, searchParams]);
  const [menu, productTypes] = await Promise.all([
    merchantCall((api) => api.GET("/v1/merchants/{merchantId}/menu", { params: { path: { merchantId } } }), { notFoundOn404: true }),
    getProductTypes(),
  ]);
  const sectionId = typeof query.sectionId === "string" ? query.sectionId : undefined;
  const created = typeof query.created === "string" ? query.created : undefined;
  return (
    <>
      {created && (
        <Alert>
          <AlertDescription>«{created}» quedó en tu catálogo. Cargá el siguiente.</AlertDescription>
        </Alert>
      )}
      <ProductEditor
        key={typeof query.n === "string" ? query.n : "new"}
        action={saveProduct.bind(null, merchantId, null)}
        sections={menu.sections}
        productTypes={productTypes}
        defaultSectionId={sectionId}
        cancelHref={`/m/${merchantId}/menu`}
        comboChoices={menu.products.filter((p) => p.active && p.comboItems.length === 0).map((p) => ({ id: p.id, name: p.name }))}
        catalog={{
          search: searchMasterCatalog.bind(null, merchantId),
          known: menu.products.filter((p) => p.barcode).map((p) => ({ id: p.id, name: p.name, barcode: p.barcode })),
        }}
      />
    </>
  );
}
