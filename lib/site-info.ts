/**
 * lib/site-info.ts
 * Satu sumber untuk alamat & kontak resmi MongondowPedia. Ubah di sini saja —
 * dipakai halaman /info & /proposal, footer email, tanda tangan Email Master,
 * dan data terstruktur (JSON-LD) di app/layout.tsx.
 *
 * Lokasi kanonik (keputusan Boss Bayu 19 Des 2026): TANPA nama jalan, pusat di
 * Kotabunan, titik persis sesuai Google Maps https://maps.app.goo.gl/74iFTNmESgXbfEvd9
 * (tempat "Bolaang Mongondow Raya", 0.810369, 124.656379, CID 14851732524037560772).
 */
export const SITE_ADDRESS = {
  /** Nama tempat di Google Maps */
  placeName: "Bolaang Mongondow Raya",
  locality: "Kotabunan",
  regency: "Kab. Bolaang Mongondow Timur",
  province: "Sulawesi Utara",
  /** ISO 3166-2 Sulawesi Utara (utk meta geo.region) */
  regionCode: "ID-SA",
  country: "Indonesia",
  countryCode: "ID",
  /** Teks pendek utk lencana/tautan peta */
  short: "Kotabunan, Boltim, Sulawesi Utara",
  /** Tautan yang dibagikan Boss (dipakai di tombol peta) */
  mapsUrl: "https://maps.app.goo.gl/74iFTNmESgXbfEvd9",
  /** URL kanonik tempat di Google Maps (via CID) utk data terstruktur */
  mapsCanonicalUrl: "https://www.google.com/maps?cid=14851732524037560772",
  geo: { latitude: 0.810369, longitude: 124.656379 },
} as const;

/** "Kotabunan, Kab. Bolaang Mongondow Timur, Sulawesi Utara, Indonesia" */
export const SITE_ADDRESS_FULL = [
  SITE_ADDRESS.locality,
  SITE_ADDRESS.regency,
  SITE_ADDRESS.province,
  SITE_ADDRESS.country,
].join(", ");

/** "0.810369;124.656379" (format meta geo.position) */
export const SITE_GEO_POSITION = `${SITE_ADDRESS.geo.latitude};${SITE_ADDRESS.geo.longitude}`;

export const SITE_MAIN_EMAIL = "developer@mongondowpedia.com";
