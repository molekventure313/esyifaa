// Netlify Scheduled Function — setiap 5 minit panggil /api/cron/fb-comments:
// jana draf AI untuk komen Facebook Page yang baru masuk (auto-reply mod cadang).
// Perlu env CRON_SECRET (sama nilai di Netlify untuk site ini).
export default async () => {
  const base = process.env.URL;   // URL utama site (disediakan Netlify)
  if (!base || !process.env.CRON_SECRET) {
    console.warn('[fb-comments-cron] URL / CRON_SECRET tiada — langkau');
    return;
  }
  const res = await fetch(`${base}/api/cron/fb-comments`, { headers: { 'x-cron-secret': process.env.CRON_SECRET } });
  console.log('[fb-comments-cron]', res.status, await res.text());
};

export const config = { schedule: '*/5 * * * *' };
