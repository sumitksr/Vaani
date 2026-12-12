/** True only when ADMIN_KEY is set and `key` matches it. Constant-time over the key length. No Node APIs, so the proxy can use it too. */
export function adminKeyMatches(key: string | null | undefined, expected = process.env.ADMIN_KEY): boolean {
  if (!expected || !key) return false;
  let diff = key.length ^ expected.length;
  for (let i = 0; i < expected.length; i++) diff |= (key.charCodeAt(i) || 0) ^ expected.charCodeAt(i);
  return diff === 0;
}

/** The dashboard opens with its own read-only key, or with the admin key. */
export function dashboardKeyMatches(key: string | null | undefined): boolean {
  return adminKeyMatches(key, process.env.DASHBOARD_KEY) || adminKeyMatches(key);
}
