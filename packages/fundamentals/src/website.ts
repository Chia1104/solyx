/** A company's site as an address to open, which many are listed without the scheme of; `null` for text that is none. */
export function websiteOf(text: string): string | null {
  const address = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  const url = URL.parse(address);

  return url?.hostname.includes(".") ? url.href : null;
}
