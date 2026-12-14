import { query } from "@/lib/db";

export type CatalogProductKind =
  | "posting_access"
  | "listing_extension"
  | "category_pin"
  | "featured";

export interface CatalogProduct {
  sku: string;
  kind: CatalogProductKind;
  name: string;
  priceIdr: number;
  durationDays: number;
}

/**
 * Katalog bawaan sesuai migrasi 006_products_and_entitlements.ts.
 * Dipakai sebagai fallback apabila tabel products belum tersedia atau kosong.
 */
export const DEFAULT_CATALOG_PRODUCTS: CatalogProduct[] = [
  {
    sku: "posting_30d",
    kind: "posting_access",
    name: "Akses Posting 1 Bulan",
    priceIdr: 19900,
    durationDays: 30,
  },
  {
    sku: "posting_365d",
    kind: "posting_access",
    name: "Akses Posting 1 Tahun",
    priceIdr: 159000,
    durationDays: 365,
  },
  {
    sku: "extend_7d",
    kind: "listing_extension",
    name: "Perpanjangan Tampil 7 Hari",
    priceIdr: 9900,
    durationDays: 7,
  },
  {
    sku: "extend_30d",
    kind: "listing_extension",
    name: "Perpanjangan Tampil 1 Bulan",
    priceIdr: 24900,
    durationDays: 30,
  },
  {
    sku: "pin_7d",
    kind: "category_pin",
    name: "Pin Kategori 7 Hari",
    priceIdr: 19900,
    durationDays: 7,
  },
  {
    sku: "pin_30d",
    kind: "category_pin",
    name: "Pin Kategori 30 Hari",
    priceIdr: 49900,
    durationDays: 30,
  },
  {
    sku: "featured_7d",
    kind: "featured",
    name: "Featured Global 7 Hari",
    priceIdr: 39900,
    durationDays: 7,
  },
  {
    sku: "featured_30d",
    kind: "featured",
    name: "Featured Global 30 Hari",
    priceIdr: 99900,
    durationDays: 30,
  },
];

const ALLOWED_KINDS = new Set<string>([
  "posting_access",
  "listing_extension",
  "category_pin",
  "featured",
]);

/**
 * Ambil katalog produk aktif dari PostgreSQL dengan fallback aman ke daftar bawaan
 * agar halaman publik tetap tampil informatif walau database belum di-seed.
 */
export async function getPublicSubscriptionCatalog(): Promise<CatalogProduct[]> {
  try {
    const rows = await query<{
      sku: string;
      kind: string;
      name: string;
      price_idr: number;
      duration_days: number;
    }>(
      `SELECT sku, kind, name, price_idr, duration_days
         FROM products
        WHERE is_active = TRUE
        ORDER BY CASE kind
          WHEN 'posting_access' THEN 1
          WHEN 'listing_extension' THEN 2
          WHEN 'category_pin' THEN 3
          WHEN 'featured' THEN 4
          ELSE 5
        END, duration_days ASC, price_idr ASC`
    );

    const valid = rows
      .filter((r) => ALLOWED_KINDS.has(r.kind))
      .map((r) => ({
        sku: r.sku,
        kind: r.kind as CatalogProductKind,
        name: r.name,
        priceIdr: Number(r.price_idr),
        durationDays: Number(r.duration_days),
      }));

    return valid.length > 0 ? valid : DEFAULT_CATALOG_PRODUCTS;
  } catch {
    return DEFAULT_CATALOG_PRODUCTS;
  }
}
