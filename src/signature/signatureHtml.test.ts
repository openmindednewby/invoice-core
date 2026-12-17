import { describe, expect, it } from 'vitest';

import { signatureHtml } from './signatureHtml';
import type { SignatureParts } from './signatureHtml';
import { SignatureLook } from './SignatureLook';

const PARTS: SignatureParts = {
  lines: ['Sam Sample', 'Sample Trading Ltd'], website: 'example.com', email: 'sam@example.test', logoCid: 'logo-1', look: SignatureLook.Stacked,
};

const LOOKS = [SignatureLook.Stacked, SignatureLook.SideBySide, SignatureLook.Compact];

describe('signatureHtml AC-02 AC-04 AC-06', () => {
  it.each(LOOKS)('in look %s, links the website and the email address', (look) => {
    const html = signatureHtml({ ...PARTS, look });

    expect(html).toContain('<a href="https://example.com"');
    expect(html).toContain('>example.com</a>');
    expect(html).toContain('<a href="mailto:sam@example.test"');
  });

  it.each(LOOKS)('in look %s, shows every signature line and the logo from the email', (look) => {
    const html = signatureHtml({ ...PARTS, look });

    expect(html).toContain('Sam Sample');
    expect(html).toContain('Sample Trading Ltd');
    expect(html).toContain('src="cid:logo-1"');
  });

  it('with the three looks, builds three different layouts', () => {
    const htmls = LOOKS.map((look) => signatureHtml({ ...PARTS, look }));

    expect(new Set(htmls).size).toBe(LOOKS.length);
  });

  it.each(LOOKS)('in look %s with no logo, has no image', (look) => {
    const html = signatureHtml({ ...PARTS, logoCid: null, look });

    expect(html).not.toContain('<img');
    expect(html).toContain('Sam Sample');
  });

  it('with no website, has no website line', () => {
    const html = signatureHtml({ ...PARTS, website: '' });

    expect(html).not.toContain('https://');
    expect(html).toContain('mailto:sam@example.test');
  });

  it('with no email address, has no mail link', () => {
    const html = signatureHtml({ ...PARTS, email: '' });

    expect(html).not.toContain('mailto:');
  });

  it('with lines given, leaves the lines unchanged', () => {
    const lines = ['Sam Sample'];

    signatureHtml({ ...PARTS, lines });

    expect(lines).toEqual(['Sam Sample']);
  });
});

describe('signatureHtml AC-10', () => {
  it.each(LOOKS)('in look %s with tags typed in a line, shows them as text', (look) => {
    const html = signatureHtml({ ...PARTS, lines: ['<script>alert(1)</script> & <a href="https://bad.test">x</a>'], look });

    expect(html).not.toContain('<script');
    expect(html).not.toContain('bad.test">');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &lt;a href=&quot;https://bad.test&quot;&gt;');
  });

  it('with a website that is not a web address, adds no link', () => {
    const html = signatureHtml({ ...PARTS, website: 'javascript:alert(1)' });

    expect(html).not.toContain('javascript:');
  });

  it('with an email address that is not one, adds no mail link', () => {
    const html = signatureHtml({ ...PARTS, email: 'x"><img src=x onerror=alert(1)>@example.test' });

    expect(html).not.toContain('onerror');
  });

  it('with quotes in the logo id, keeps them inside the attribute', () => {
    const html = signatureHtml({ ...PARTS, logoCid: 'a" onerror="alert(1)' });

    expect(html).not.toContain('" onerror="');
  });
});

function betweenLogoAndName(html: string): string {
  const logoEnd = html.indexOf('>', html.indexOf('<img'));
  return html.slice(logoEnd, html.indexOf('Sam Sample', logoEnd));
}

describe('signatureHtml looks as named on the pick page', () => {
  it('in look A, puts the logo in a cell beside the lines', () => {
    const html = signatureHtml({ ...PARTS, look: 'A' as SignatureLook });

    expect(betweenLogoAndName(html)).toContain('</td><td');
    expect(betweenLogoAndName(html)).not.toContain('</tr>');
  });

  it('in look B, puts the logo in a row above the lines', () => {
    const html = signatureHtml({ ...PARTS, look: 'B' as SignatureLook });

    expect(betweenLogoAndName(html)).toContain('</tr><tr>');
  });
});

describe('signatureHtml look C and logo size', () => {
  it('in look C, puts the logo right under the name line', () => {
    const html = signatureHtml({ ...PARTS, look: SignatureLook.Compact });

    const logoAt = html.indexOf('<img');
    expect(html.indexOf('Sam Sample</td>')).toBeLessThan(logoAt);
    expect(html.indexOf('Sample Trading Ltd')).toBeGreaterThan(logoAt);
  });

  it.each(LOOKS)('in look %s with a logo size, gives the image width and height', (look) => {
    const html = signatureHtml({ ...PARTS, look, logoSize: { width: 160, height: 40 } });

    expect(html).toContain('width="160" height="40"');
  });
});
