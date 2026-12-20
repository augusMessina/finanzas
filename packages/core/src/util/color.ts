/**
 * A `#rrggbb` colour, or null for anything else. Category colours end up in CSS backgrounds, and
 * a database file can come from elsewhere: `url(…)` there would make the window call a server.
 */
export function plainColor(color: string | null): string | null {
  return color != null && /^#[0-9a-f]{6}$/i.test(color) ? color : null;
}
