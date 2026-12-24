/** Fuso em que o servidor conta os dias (aporte automático, baixa na criação). */
const FORMAT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** "Hoje" como o servidor o conta (`AAAA-MM-DD`), qualquer que seja o fuso do aparelho. */
export function serverTodayIso(now: Date = new Date()): string {
  const parts = Object.fromEntries(FORMAT.formatToParts(now).map((part) => [part.type, part.value]));
  return `${parts['year']}-${parts['month']}-${parts['day']}`;
}
