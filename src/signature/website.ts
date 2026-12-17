import { InvoiceError } from '../types';

const SCHEME = /^https?:\/\//i;
const HOST = /^[a-z\d](?:[a-z\d-]*[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]*[a-z\d])?)+(?::\d{1,5})?$/i;
const REST = /^(?:[/?#][^\s"'<>\\`]*)?$/;
const REST_START = /[/?#]/;

function isWebAddress(address: string): boolean {
  const withoutScheme = address.replace(SCHEME, '');
  const restAt = withoutScheme.search(REST_START);
  const host = restAt === -1 ? withoutScheme : withoutScheme.slice(0, restAt);
  const rest = restAt === -1 ? '' : withoutScheme.slice(restAt);
  return HOST.test(host) && REST.test(rest);
}

/** The refusal for a website that is not a web address. */
export const WEBSITE_REFUSAL = { path: 'company.website', message: 'must be a web address such as example.com' };

/** The address to link to for a typed website, or null when it is not a web address. */
export function websiteHref(value: string): string | null {
  const address = value.trim();
  if (!isWebAddress(address)) {
    return null;
  }
  return SCHEME.test(address) ? address : `https://${address}`;
}

/** Returns the address to link to for a typed website; refuses anything that is not a web address. */
export function checkWebsite(value: string): string {
  const href = websiteHref(value);
  if (href === null) {
    throw new InvoiceError([WEBSITE_REFUSAL]);
  }
  return href;
}
