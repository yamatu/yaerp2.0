/**
 * Display-only formatter for user/staff names across YaERP.
 *
 * Capitalizes the first letter of each Latin word (e.g. "janice" -> "Janice",
 * "flora" -> "Flora", "calara" -> "Calara", "bob" -> "Bob", "admin" -> "Admin",
 * "john doe" -> "John Doe", "mary-jane" -> "Mary-Jane") while preserving CJK
 * characters and existing uppercase initials (e.g. "McDonald", "IT").
 *
 * Display-only: NEVER use to mutate login credentials, editable username input
 * values, or API request payloads.
 */
export function formatUserDisplayName(name?: string | null): string {
  if (!name) return "";
  const trimmed = name.trim();
  if (!trimmed) return "";
  return trimmed.replace(/(^|[\s-])([a-z])/g, (_, sep: string, ch: string) => {
    return `${sep}${ch.toUpperCase()}`;
  });
}
