// Only the local helper may contact an image provider. Apply the same rule to
// preloads and persisted cards, even on clients without CSP support.
export function posterSource(value: unknown): string {
  if (typeof value !== 'string' || value.length > 1024) return '';
  if (
    /^\/(?:poster\?path=|catalog-poster\?url=)[\w.:%/-]+(?:&imdb=tt\d{1,12})?$/.test(
      value,
    ) ||
    /^\/filmix-poster\?id=[1-9]\d{0,9}$/.test(value) ||
    /^\/mock\/poster\/(movie|tv)-\d+\.svg$/.test(value)
  )
    return value;
  return '';
}
