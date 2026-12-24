const RESERVED = ['www', 'app', 'api', 'admin', 'mail', 'support', 'help', 'status', 'billing', 'docs', 'static', 'assets', 'retovix'];

/** `free` is false when the text needs a number behind it. */
export function toSlug(name: string) {
  const text = name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 35).replace(/-+$/, '');
  // Names in Tamil or Hindi letters leave nothing.
  if (text.length < 3) return { text: text ? `${text}-shop` : 'shop', free: false };
  return { text, free: !RESERVED.includes(text) };
}

/** The dashboard of a business in the app (project `web`). The workspace is checked on the server, not taken from here. */
export function dashboardUrl(webOrigin: string, tenant: { slug: string; name: string }, plan: string) {
  return `${webOrigin}/?${new URLSearchParams({ tenant: tenant.slug, name: tenant.name, plan }).toString()}`;
}
