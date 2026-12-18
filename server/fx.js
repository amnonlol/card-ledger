// Exchange rates from the European Central Bank's public reference rates: one small XML file,
// updated once per working day at about 16:00 CET. Used only to place euro values on the dollar
// scale of the collection and card charts, and to show dollar prices in shekels too; they never
// change a stored price.

export const ECB_DAILY_URL = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';

/** { date: 'YYYY-MM-DD', usd_per_eur, ils_per_eur } from the ECB daily file; ils_per_eur is null if it is not there. */
export function parseEcbDaily(xml) {
  const text = String(xml ?? '');
  const date = /<Cube\s+time=['"](\d{4}-\d{2}-\d{2})['"]/.exec(text)?.[1];
  const perEuro = currency => Number(new RegExp(`<Cube\\s+currency=['"]${currency}['"]\\s+rate=['"]([0-9.]+)['"]`).exec(text)?.[1]);
  const usd = perEuro('USD');
  const ils = perEuro('ILS');
  if (!date || !(usd > 0)) throw new Error('The ECB rates file has an unexpected shape');
  return { date, usd_per_eur: usd, ils_per_eur: ils > 0 ? ils : null };
}

export async function fetchEcbRate({ url = ECB_DAILY_URL, userAgent, fetchImpl = globalThis.fetch }) {
  const res = await fetchImpl(url, {
    headers: { 'User-Agent': userAgent, Accept: 'application/xml, text/xml' },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`ECB rates returned HTTP ${res.status}`);
  return parseEcbDaily(await res.text());
}

export function storeFxRate(db, { date, usd_per_eur, ils_per_eur = null }) {
  db.prepare(`
    INSERT INTO fx_rates (date, usd_per_eur, ils_per_eur) VALUES (?, ?, ?)
    ON CONFLICT(date) DO UPDATE SET usd_per_eur = excluded.usd_per_eur, ils_per_eur = COALESCE(excluded.ils_per_eur, ils_per_eur)`).run(date, usd_per_eur, ils_per_eur);
  return { date, usd_per_eur, ils_per_eur };
}

/** The most recent dollar rate on record, or null. */
export function latestFxRate(db) {
  const row = db.prepare('SELECT date, usd_per_eur FROM fx_rates ORDER BY date DESC LIMIT 1').get();
  return row ? { date: row.date, usd_per_eur: row.usd_per_eur } : null;
}

/** The most recent shekel rate on record, as shekels per dollar, or null: the ECB gives both per euro, on the same day. */
export function latestShekelRate(db) {
  const row = db.prepare('SELECT date, ils_per_eur / usd_per_eur AS rate FROM fx_rates WHERE ils_per_eur IS NOT NULL ORDER BY date DESC LIMIT 1').get();
  return row ? { date: row.date, ils_per_usd: row.rate } : null;
}
