/**
 * E-Syifa — Backfill SEMUA email SOA COD NinjaVan sejak mula guna API NinjaVan (5/11/2026).
 * ---------------------------------------------------------------------------------------
 * Tambah fail ini ke projek Apps Script "MvFlip SOA" yang sama (+ → Script → namakan "esyifa-backfill"),
 * paste kod ini → Save → pilih fungsi `esyifaBackfillSoa` → Run.
 *
 * Guna Script Properties sedia ada: IMPORT_URL_2 & IMPORT_SECRET_2 (E-Syifa sahaja — MvFlip tidak dihantar).
 * - Email lama sebelum 18/11 (yang skrip MvFlip tak ambil) → diproses penuh (COD diterima + caj).
 * - Email yang dah diproses → server isi caj sebenar (pos, COD fee, SST) sahaja; status COD tak disentuh.
 * - Selamat dijalankan berulang kali (server tolak fail sama). Jika "Exceeded maximum execution time",
 *   Run sekali lagi — email yang dah siap dilangkau.
 * Log juga menyenaraikan lampiran NinjaVan lain yang DILANGKAU (bukan fail SOA) — semak jika ada yang patut diproses.
 */
var ESY_BF_FROM = '2026/11/01';
var ESY_BF_ACCOUNT = 'MOLEK VENTURE';
var ESY_BF_KEY = 'ESYIFA_BF_DONE';

function esyifaBackfillSoa() {
  var props = PropertiesService.getScriptProperties();
  var url = props.getProperty('IMPORT_URL_2');
  var secret = props.getProperty('IMPORT_SECRET_2');
  if (!url || !secret) throw new Error('Set IMPORT_URL_2 & IMPORT_SECRET_2 dalam Script Properties dahulu.');
  var done = JSON.parse(props.getProperty(ESY_BF_KEY) || '[]');

  // Semua pengirim @ninjavan.co (bukan seorang sahaja) — email awal mungkin dari alamat lain
  var threads = GmailApp.search('from:ninjavan.co has:attachment after:' + ESY_BF_FROM, 0, 200).reverse();
  var sent = 0, failed = 0, skipped = 0;
  threads.forEach(function (thread) {
    thread.getMessages().forEach(function (msg) {
      if (msg.getFrom().toLowerCase().indexOf('ninjavan.co') < 0) return;
      var id = msg.getId();
      if (done.indexOf(id) >= 0) return;
      var ok = true;
      msg.getAttachments().forEach(function (att) {
        var name = att.getName() || '';
        var up = name.toUpperCase();
        if (!/\.(xlsx?|csv)$/i.test(name) || up.indexOf('SOA') < 0 || up.indexOf(ESY_BF_ACCOUNT) < 0) {
          console.log('Langkau: ' + name + ' | ' + msg.getSubject() + ' | ' + msg.getDate().toISOString().slice(0, 10));
          skipped++;
          return;
        }
        var res = UrlFetchApp.fetch(url, {
          method: 'post',
          contentType: 'application/json',
          headers: { 'X-Import-Secret': secret },
          payload: JSON.stringify({ file_name: name, file_base64: Utilities.base64Encode(att.getBytes()), gmail_message_id: id }),
          muteHttpExceptions: true,
        });
        var code = res.getResponseCode();
        console.log('[E-Syifa] ' + name + ' → ' + code + ' ' + res.getContentText().slice(0, 300));
        if (code === 200) sent++; else { ok = false; failed++; }
      });
      if (ok) {
        done.push(id);
        props.setProperty(ESY_BF_KEY, JSON.stringify(done.slice(-500)));
      }
    });
  });
  console.log('Selesai: ' + sent + ' fail dihantar, ' + failed + ' gagal, ' + skipped + ' lampiran dilangkau, ' + threads.length + ' thread.');
}

/** Jalankan jika mahu hantar SEMUA semula dari awal (cth selepas server dikemas kini). */
function esyifaBackfillReset() {
  PropertiesService.getScriptProperties().deleteProperty(ESY_BF_KEY);
  console.log('Rekod backfill E-Syifa dikosongkan.');
}
