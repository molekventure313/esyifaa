/**
 * E-Syifa — Hantar SEMUA email SOA COD NinjaVan sejak produk fizikal pertama (sabun, order pertama 9/9/2026),
 * termasuk order lama sebelum guna API, untuk AUDIT BERAT.
 * ------------------------------------------------------------------------------------------------------------
 * Tujuan: cari parcel yang dicaj lebih kerana timbangan NinjaVan salah (cth 2 pek garam ditimbang 19kg).
 * Fail HANYA disimpan untuk analisis — status COD, batch remittance & caj parcel dalam sistem TIDAK disentuh.
 *
 * Cara guna: dalam projek Apps Script "MvFlip SOA" yang sama → + → Script → namakan "esyifa-audit-berat",
 * paste kod ini → Save → pilih fungsi `esyifaAuditBerat` → Run.
 * Guna Script Properties sedia ada: IMPORT_URL_2 & IMPORT_SECRET_2 (URL audit diterbitkan dari IMPORT_URL_2).
 * Jika keluar "Exceeded maximum execution time", Run sekali lagi — email yang dah siap dilangkau.
 * Selamat dijalankan berulang kali (server simpan ikut hash fail — tiada pendua).
 */
var ESY_AUD_FROM = '2026/09/01';   // order sabun pertama 9/9/2026
var ESY_AUD_ACCOUNT = 'MOLEK VENTURE';
var ESY_AUD_KEY = 'ESYIFA_AUDIT_DONE';

function esyifaAuditBerat() {
  var props = PropertiesService.getScriptProperties();
  var base = props.getProperty('IMPORT_URL_2');
  var secret = props.getProperty('IMPORT_SECRET_2');
  if (!base || !secret) throw new Error('Set IMPORT_URL_2 & IMPORT_SECRET_2 dalam Script Properties dahulu.');
  var url = props.getProperty('AUDIT_URL') || base.replace(/\/api\/webhooks\/[^/?#]+/, '/api/webhooks/ninjavan-soa-audit');
  if (url === base) throw new Error('Tak dapat terbitkan URL audit dari IMPORT_URL_2 — set Script Property AUDIT_URL = https://<domain>/api/webhooks/ninjavan-soa-audit');
  var done = JSON.parse(props.getProperty(ESY_AUD_KEY) || '[]');
  var started = Date.now();
  var sent = 0, failed = 0, skipped = 0, threadsSeen = 0;

  // Semua email NinjaVan berlampiran sejak ESY_AUD_FROM (halaman 100 thread setiap kali)
  for (var start = 0; ; start += 100) {
    var threads = GmailApp.search('from:ninjavan.co has:attachment after:' + ESY_AUD_FROM, start, 100);
    if (!threads.length) break;
    threadsSeen += threads.length;
    for (var t = 0; t < threads.length; t++) {
      var msgs = threads[t].getMessages();
      for (var m = 0; m < msgs.length; m++) {
        var msg = msgs[m];
        if (msg.getFrom().toLowerCase().indexOf('ninjavan.co') < 0) continue;
        var id = msg.getId();
        if (done.indexOf(id) >= 0) continue;
        if (Date.now() - started > 5 * 60 * 1000) {   // elak had 6 minit Apps Script
          console.log('Hampir had masa — Run sekali lagi untuk sambung. Setakat ini: ' + sent + ' fail dihantar.');
          return;
        }
        var ok = true;
        msg.getAttachments().forEach(function (att) {
          var name = att.getName() || '';
          var up = name.toUpperCase();
          if (!/\.(xlsx?|csv)$/i.test(name) || up.indexOf('SOA') < 0 || up.indexOf(ESY_AUD_ACCOUNT) < 0) { skipped++; return; }
          var res = UrlFetchApp.fetch(url, {
            method: 'post',
            contentType: 'application/json',
            headers: { 'X-Import-Secret': secret },
            payload: JSON.stringify({ file_name: name, file_base64: Utilities.base64Encode(att.getBytes()), gmail_message_id: id, email_date: msg.getDate().toISOString() }),
            muteHttpExceptions: true,
          });
          var code = res.getResponseCode();
          console.log('[audit] ' + msg.getDate().toISOString().slice(0, 10) + ' ' + name + ' → ' + code + ' ' + res.getContentText().slice(0, 200));
          if (code === 200) sent++; else { ok = false; failed++; }
        });
        if (ok) {
          done.push(id);
          props.setProperty(ESY_AUD_KEY, JSON.stringify(done.slice(-3000)));
        }
      }
    }
  }
  console.log('Selesai: ' + sent + ' fail SOA dihantar, ' + failed + ' gagal, ' + skipped + ' lampiran lain dilangkau, ' + threadsSeen + ' thread disemak.');
}

/** Kosongkan rekod jika mahu hantar semula semua dari awal. */
function esyifaAuditBeratReset() {
  PropertiesService.getScriptProperties().deleteProperty(ESY_AUD_KEY);
  console.log('Rekod audit berat dikosongkan.');
}
