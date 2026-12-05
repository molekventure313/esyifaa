// Komen Facebook — pengetahuan lalai setiap produk untuk draf jawapan AI (server sahaja).
// HQ boleh ubah di panel Komen Facebook → Pengetahuan produk (disimpan dalam fb_product_knowledge, mengatasi lalai ini).
// Sumber: salespage rasmi & skill produk. JANGAN tulis tempoh pengisian ("diisi selama … hari") di sini.
import { PRODUCTS, productOf } from '@/lib/products';

// Penutup tetap setiap jawapan (link order produk ditampal di baris selepasnya). Tukar ayat promo di sini bila promo berubah.
export const REPLY_FOOTER = 'Tekan link di bawah untuk order di website sekarang. Sekarang ada promo Beli 1 Free 1 👇';

const SITE = 'https://e-syifa.com';
export const SITE_LINK = SITE;   // link penutup bila produk komen tak dapat ditentukan

const SABUN = `Nama: Sabun Garam Himalaya Pengisian E-Syifa (200g seketul).
Apa itu: garam Himalaya asli 100% tanpa campuran, diisi ayat ruqyah Al-Quran, doa & zikir oleh perawat E-Syifa. Untuk mandian — ikhtiar bersihkan fizikal & rohani serentak. Bukan tangkal / azimat; ruqyah syar'iyyah, tiada unsur syirik, kuasa milik Allah.
Tiada buih: normal, sebab 100% garam tanpa bahan pembuih.
Cara guna: (1) rendam sabun dalam sebaldi air, (2) kacau sampai garam larut kemudian angkat sabun, (3) mandi dengan air itu sambil berniat & berdoa dalam hati ("Ya Jabbar" untuk gangguan, "Ya Syafi" untuk kesembuhan). Mula dengan Bismillah.
Dua cara mandi, dua-dua boleh: (a) guna air garam itu sebagai mandian seperti biasa, ATAU (b) mandi biasa dulu, kemudian guna air garam itu sebagai bilasan terakhir.
Reaksi masa mandi (sendawa, loya, rasa sakit / "angin" keluar): tanda badan bertindak balas — teruskan mandi setiap hari, 2 kali sehari (pagi & petang), sehingga reaksi tiada.
Sesuai untuk: dewasa & kanak-kanak, seisi keluarga.
Harga promo: Beli 1 Free 1 = 2 ketul RM39 (+ pos RM5) · Beli 2 Free 2 = 4 ketul RM70 (free pos) · Beli 4 Free 2 = 6 ketul RM90 (free pos + FREE Minyak Kasturi Kijang).
Pos: Semenanjung seperti di atas. Sabah / Sarawak RM10 semua pakej, bayaran FPX sahaja.
Bayaran: COD (bayar masa terima) atau FPX.
Jaminan: parcel rosak semasa penghantaran diganti unit baharu tanpa caj. Tiada jaminan wang dikembalikan.
Sokongan: bimbingan cara guna diberi selepas order.
Tiada maklumat (jangan reka; arahkan ke website): tempoh penghantaran, berapa lama tahan seketul, berapa lama nak rasa kesan, kulit sensitif.`;

const GARAM = `Nama: Garam Pengasihan Masakan E-Syifa (250g sepek).
Apa itu: garam bukit Himalaya asli gred makanan, diisi ayat ruqyah pembatal sihir pemisah & ayat mahabbah Al-Quran oleh perawat E-Syifa. Ikhtiar dari dapur untuk rumah tangga yang retak / pasangan panas baran atau dingin. Ruqyah syar'iyyah berasaskan Al-Quran & Sunnah — tiada jin, wafak, tangkal atau unsur syirik.
Cara guna: guna sebagai garam masakan harian — secubit dua dalam gulai, sup, lauk atau nasi; atau larutkan secubit kecil dalam minuman (teh / kopi / air kosong). Semasa masukkan garam, niat dalam hati mohon Allah lembutkan hati pasangan & hapuskan sihir pemisah, dan selawat 3 kali. Tiada ritual pelik atau pantang larang.
Sesuai untuk: seisi keluarga, anak-anak pun boleh makan.
Harga promo: Beli 1 Free 1 = 2 pek RM39 (+ pos RM5) · Beli 2 Free 2 = 4 pek RM70 (free pos) · Beli 4 Free 2 = 6 pek RM90 (free pos + FREE Minyak Kasturi Kijang).
Pos: Semenanjung seperti di atas, 1–3 hari bekerja. Sabah / Sarawak RM10 semua pakej, 3–5 hari bekerja, bayaran FPX sahaja.
Bayaran: COD (barang sampai baru bayar) atau FPX. Dihantar melalui NinjaVan / J&T, dibungkus kemas & berprivasi.
Jaminan: Jaminan Pulangan Wang 30 Hari — jika tiada perubahan selepas guna dalam masakan harian selama 30 hari, wang dipulangkan.
Tiada maklumat (jangan reka; arahkan ke website): berapa lama nak nampak kesan, soal hukum / masalah rumah tangga yang rumit.`;

// kunci produk → { link lalai (HQ), pengetahuan lalai }
export const KNOWLEDGE_DEFAULTS = {
  'sabun-garam': { link: `${SITE}/sabun-garam`, knowledge: SABUN },
  'garam-pengasihan': { link: `${SITE}/garam-pengasihan`, knowledge: GARAM },
  'kasturi-kijang': { link: `${SITE}/kasturi-kijang`, knowledge: '' },
};

export const KNOWLEDGE_PRODUCTS = PRODUCTS.map(p => ({ key: p.key, label: p.label }));

/** Link iklan / salespage → kunci produk (null jika bukan SP produk yang dikenali, cth SP Generator /s/…). */
export function productFromLink(link) {
  if (!link) return null;
  try {
    const segs = new URL(link).pathname.split('/').filter(Boolean);
    for (const s of segs) {
      const k = productOf(s.toLowerCase());
      if (k) return k;
    }
  } catch { /* bukan URL */ }
  return null;
}
