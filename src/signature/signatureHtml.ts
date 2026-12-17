import { isValidEmail } from '../contacts';
import { SignatureLook } from './SignatureLook';
import { websiteHref } from './website';

/** The logo's size on screen in CSS pixels, already within 200x80. */
export interface LogoSize {
  width: number;
  height: number;
}

/** What the HTML signature is built from. */
export interface SignatureParts {
  lines: string[];
  website: string;
  email: string;
  logoCid: string | null;
  look: SignatureLook;
  logoSize?: LogoSize;
}

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const TEXT_STYLE = 'font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:20px;';
const CELL = `<td style="${TEXT_STYLE}padding:0;vertical-align:top;">`;
const LOGO_STYLE = 'display:block;border:0;max-width:200px;max-height:80px;width:auto;height:auto;';

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);
}

function link(href: string, text: string): string {
  return `<a href="${escapeHtml(href)}" style="color:inherit;">${escapeHtml(text)}</a>`;
}

function textRows({ lines, website, email }: SignatureParts): string[] {
  const href = websiteHref(website);
  const address = email.trim();
  return [
    ...lines.map(escapeHtml),
    ...(href === null ? [] : [link(href, website.trim())]),
    ...(isValidEmail(address) ? [link(`mailto:${address}`, address)] : []),
  ];
}

function sizeAttributes(size: LogoSize | undefined): string {
  return size === undefined ? '' : ` width="${Math.round(size.width)}" height="${Math.round(size.height)}"`;
}

function logoImage({ logoCid, lines, logoSize }: SignatureParts): string {
  if (logoCid === null) {
    return '';
  }
  return `<img src="cid:${escapeHtml(logoCid)}" alt="${escapeHtml(lines[0] ?? '')}"${sizeAttributes(logoSize)} style="${LOGO_STYLE}">`;
}

function table(rows: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">${rows}</table>`;
}

function stacked(text: string[], logo: string): string {
  const logoRow = logo === '' ? '' : `<tr>${CELL}${logo}</td></tr><tr><td style="height:8px;font-size:0;line-height:0;">&nbsp;</td></tr>`;
  return table(`${logoRow}<tr>${CELL}${text.join('<br>')}</td></tr>`);
}

function sideBySide(text: string[], logo: string): string {
  const logoCell = logo === '' ? '' : `${CELL}${logo}</td><td style="width:16px;font-size:0;line-height:0;">&nbsp;</td>`;
  const textCell = `<td style="${TEXT_STYLE}padding:0 0 0 ${logo === '' ? '0' : '12px'};vertical-align:top;border-left:${logo === '' ? '0' : '2px solid'};">`;
  return table(`<tr>${logoCell}${textCell}${text.join('<br>')}</td></tr>`);
}

function compact(text: string[], logo: string): string {
  const [name = '', ...rest] = text;
  const logoRow = logo === '' ? '' : `<tr><td style="padding:4px 0;">${logo}</td></tr>`;
  const restRow = rest.length === 0 ? '' : `<tr>${CELL}${rest.join(' &middot; ')}</td></tr>`;
  return table(`<tr><td style="${TEXT_STYLE}padding:8px 0 0 0;border-top:1px solid;">${name}</td></tr>${logoRow}${restRow}`);
}

/** Email-safe HTML for the signature: tables and inline styles, every typed value escaped. */
export function signatureHtml(parts: SignatureParts): string {
  const text = textRows(parts);
  const logo = logoImage(parts);
  if (parts.look === SignatureLook.SideBySide) {
    return sideBySide(text, logo);
  }
  return parts.look === SignatureLook.Compact ? compact(text, logo) : stacked(text, logo);
}
