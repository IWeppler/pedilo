import { notFound } from "next/navigation";
import { Suspense } from "react";

import { ImageUpload } from "@/components/image-upload";
import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { ProductEditor } from "@/components/product-editor";
import { TableSkeleton } from "@/components/table-skeleton";
import { getProductTypes, merchantCall } from "@/lib/api";

import { removeProductImage, saveProduct, uploadProductImage } from "../../actions";

type Props = PageProps<"/m/[merchantId]/menu/products/[productId]">;

export default function EditProductPage({ params, searchParams }: Props) {
  return (
    <>
      <PageHeader title="Editar producto" />
      <Suspense fallback={<TableSkeleton rows={8} />}>
        <EditProduct params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function EditProduct({ params, searchParams }: Pick<Props, "params" | "searchParams">) {
  const [{ merchantId, productId }, query] = await Promise.all([params, searchParams]);
  const [menu, productTypes] = await Promise.all([
    merchantCall((api) => api.GET("/v1/merchants/{merchantId}/menu", { params: { path: { merchantId } } }), { notFoundOn404: true }),
    getProductTypes(),
  ]);
  const product = menu.products.find((p) => p.id === productId);
  if (!product) notFound();
  return (
    <>
      {query.photoError && (
        <Alert variant="destructive">
          <AlertDescription>El producto se creó, pero la foto no se pudo subir. Probá de nuevo acá.</AlertDescription>
        </Alert>
      )}
      <ImageUpload
        label="Foto"
        hint="Sacala de cerca y con buena luz. Podés subir la foto del celular: la achicamos nosotros."
        currentUrl={product.imageUrl}
        upload={uploadProductImage.bind(null, merchantId, product.id)}
        remove={removeProductImage.bind(null, merchantId, product.id)}
      />
      <ProductEditor
      action={saveProduct.bind(null, merchantId, product.id)}
      sections={menu.sections}
      productTypes={productTypes}
      product={product}
      cancelHref={`/m/${merchantId}/menu`}
        comboChoices={menu.products.filter((p) => p.active && p.comboItems.length === 0).map((p) => ({ id: p.id, name: p.name }))}
      />
    </>
  );
}
