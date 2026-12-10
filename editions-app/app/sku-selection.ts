interface PickerProduct {
  id: string;
  title: string;
  hasOnlyDefaultVariant: boolean;
  variants: ReadonlyArray<{ id?: string; title?: string; sku?: string | null }>;
}

export function skuSelection(products: readonly PickerProduct[] | undefined) {
  if (!products?.length) return;
  const [product] = products;
  if (products.length !== 1 || product.variants.length !== 1) {
    return { error: "Select exactly one variant to issue a garment tag." };
  }
  const [variant] = product.variants;
  const sku = variant.sku?.trim();
  if (!variant.id || !sku) return { error: "Select a variant that has a SKU." };
  const variantTitle = product.hasOnlyDefaultVariant ? undefined : variant.title;
  return {
    selection: {
      productId: product.id,
      id: variant.id,
      label: [sku, product.title, variantTitle].filter(Boolean).join(" · "),
    },
  };
}
