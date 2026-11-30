/**
 * E-Syifa — Auto baca email "COD SOA" NinjaVan dari Gmail → tanda COD diterima dalam E-Syifa.
 *
 * Pasang (sekali sahaja) — lihat docs/ninjavan-cod-gmail-setup.md:
 *   1. script.google.com → New project → paste fail ini.
 *   2. Project Settings → Script Properties → tambah:
 *        INBOX_URL    = https://<domain E-Syifa>/api/webhooks/ninjavan-remittance
 *        INBOX_SECRET = (nilai NINJAVAN_REMIT_INBOX_SECRET di Netlify)
 *   3. Pilih fungsi `pasangTrigger` → Run → Allow (akses Gmail anda sendiri).
 *   4. Pilih fungsi `prosesEmailCod` → Run sekali untuk uji.
 *
 * Script berjalan setiap jam. Email yang berjaya diproses diberi label LABEL supaya tak dihantar dua kali.
 * Server juga menolak fail yang sama (hash) — selamat jika dihantar semula.
 */
const QUERY = 'from:ninjavan.co subject:"COD SOA" has:attachment newer_than:30d';
const LABEL = 'E-Syifa/COD Diproses';
const MAX_THREADS = 20;

function prosesEmailCod() {
  const props = PropertiesService.getScriptProperties();
  const url = props.getProperty('INBOX_URL');
  const secret = props.getProperty('INBOX_SECRET');
  if (!url || !secret) throw new Error('Set INBOX_URL & INBOX_SECRET dalam Script Properties dahulu.');

  const label = GmailApp.getUserLabelByName(LABEL) || GmailApp.createLabel(LABEL);
  const threads = GmailApp.search(`${QUERY} -label:"${LABEL}"`, 0, MAX_THREADS);
  let ok = 0;

  threads.forEach(thread => {
    let threadOk = true;
    thread.getMessages().forEach(msg => {
      const files = msg.getAttachments({ includeInlineImages: false })
        .filter(a => /\.(xlsx|xls|csv)$/i.test(a.getName()))
        .map(a => ({ name: a.getName(), base64: Utilities.base64Encode(a.getBytes()) }));
      if (!files.length) return;

      const res = UrlFetchApp.fetch(url, {
        method: 'post',
        contentType: 'application/json',
        headers: { 'x-inbox-secret': secret },
        payload: JSON.stringify({
          message_id: msg.getId(), subject: msg.getSubject(), from: msg.getFrom(),
          date: msg.getDate().toISOString(), files: files,
        }),
        muteHttpExceptions: true,
      });
      const code = res.getResponseCode();
      console.log(`${msg.getSubject()} → ${code} ${res.getContentText().slice(0, 500)}`);
      if (code !== 200) threadOk = false;
    });
    if (threadOk) { thread.addLabel(label); ok++; }
  });
  console.log(`Selesai: ${ok}/${threads.length} thread diproses.`);
}

/** Jalankan sekali: cipta trigger setiap jam (padam trigger lama dahulu) */
function pasangTrigger() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'prosesEmailCod')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('prosesEmailCod').timeBased().everyHours(1).create();
  console.log('Trigger setiap jam dipasang.');
}
