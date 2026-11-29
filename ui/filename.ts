/**
 * Dateinamen-Vorlagen wie bei `strftime`: `Snapr %Y-%m-%d %H.%M.%S` → `Snapr 2026-11-29 22.31.05`.
 * Reine Funktion ohne DOM – getestet in `filename.test.ts`.
 */

const pad = (n: number, len = 2) => String(n).padStart(len, '0');

/** ISO-Kalenderwoche (1–53). */
function isoWeek(d: Date): number {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(t.getUTCFullYear(), 0, 1);
  return Math.ceil(((t.getTime() - yearStart) / 86400000 + 1) / 7);
}

function dayOfYear(d: Date): number {
  return Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(d.getFullYear(), 0, 0)) / 86400000);
}

/** Alle Platzhalter in der Reihenfolge, in der sie in den Einstellungen gezeigt werden. */
export const TOKENS = ['Y', 'y', 'm', 'B', 'b', 'd', 'A', 'a', 'j', 'W', 'H', 'I', 'p', 'M', 'S'] as const;
export type Token = (typeof TOKENS)[number];

/** Wert eines Platzhalters für Datum `d` in Sprache `locale`. */
export function tokenValue(token: Token, d: Date, locale: string): string {
  const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, o).format(d);
  switch (token) {
    case 'Y': return String(d.getFullYear());
    case 'y': return pad(d.getFullYear() % 100);
    case 'm': return pad(d.getMonth() + 1);
    case 'B': return fmt({ month: 'long' });
    case 'b': return fmt({ month: 'short' }).replace(/\.$/, '');
    case 'd': return pad(d.getDate());
    case 'A': return fmt({ weekday: 'long' });
    case 'a': return fmt({ weekday: 'short' }).replace(/\.$/, '');
    case 'j': return pad(dayOfYear(d), 3);
    case 'W': return pad(isoWeek(d));
    case 'H': return pad(d.getHours());
    case 'I': return pad(d.getHours() % 12 || 12);
    case 'p': return d.getHours() < 12 ? 'AM' : 'PM';
    case 'M': return pad(d.getMinutes());
    case 'S': return pad(d.getSeconds());
  }
}

/** Löst alle `%X`-Platzhalter auf; `%%` ergibt `%`, unbekannte bleiben stehen. */
export function expandTemplate(template: string, d: Date, locale = 'en'): string {
  return template.replace(/%(.)/g, (whole, ch: string) =>
    ch === '%' ? '%' : (TOKENS as readonly string[]).includes(ch) ? tokenValue(ch as Token, d, locale) : whole);
}
