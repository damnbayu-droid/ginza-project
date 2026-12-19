/**
 * lib/site-info.ts
 * Satu sumber untuk alamat & kontak resmi MongondowPedia. Ubah di sini saja —
 * dipakai halaman /info & /proposal, footer email, tanda tangan Email Master,
 * dan data terstruktur (JSON-LD) di app/layout.tsx.
 *
 * Alamat default (19 Des 2026, permintaan Boss Bayu) diambil dari titik Google
 * Maps https://maps.app.goo.gl/74iFTNmESgXbfEvd9 — "Bolaang Mongondow Raya",
 * koordinat 0.810369, 124.656379 (Bulawan Satu, Kotabunan, Boltim).
 */
export const SITE_ADDRESS = {
  placeName: "Bolaang Mongondow Raya",
  village: "Desa Bulawan Satu",
  district: "Kec. Kotabunan",
  regency: "Kab. Bolaang Mongondow Timur",
  province: "Sulawesi Utara",
  country: "Indonesia",
  countryCode: "ID",
  /** Teks pendek utk lencana/tautan peta */
  short: "Bulawan Satu, Kotabunan, Boltim",
  mapsUrl: "https://maps.app.goo.gl/74iFTNmESgXbfEvd9",
  geo: { latitude: 0.810369, longitude: 124.656379 },
} as const;

/** "Desa Bulawan Satu, Kec. Kotabunan, Kab. Bolaang Mongondow Timur, Sulawesi Utara, Indonesia" */
export const SITE_ADDRESS_FULL = [
  SITE_ADDRESS.village,
  SITE_ADDRESS.district,
  SITE_ADDRESS.regency,
  SITE_ADDRESS.province,
  SITE_ADDRESS.country,
].join(", ");

/** Email utama yang tampil di situs (masuk ke Email Master & diteruskan ke owner/admin). */
export const SITE_MAIN_EMAIL = "developer@mongondowpedia.com";
