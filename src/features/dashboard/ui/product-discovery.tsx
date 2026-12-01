"use client";
import { ProductDiscoveryUpload } from "./product-discovery-upload";
import styles from "./account-campaign-compare.module.css";

export function ProductDiscovery({ products, tags }: { products: { name: string; sku: string; tagId: string }[]; tags: { id: string; name: string }[] }) {
  return <main className={styles.compareWorkspace} aria-labelledby="product-discovery-upload-heading">
    <ProductDiscoveryUpload known={products.map(product => ({ name: product.name, sku: product.sku, tag: tags.find(tag => tag.id === product.tagId)?.name }))} />
  </main>;
}
