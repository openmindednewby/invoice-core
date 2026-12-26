import type { InvoiceLayout } from './layouts';
import { amountHead, value, WHITE } from './pdfCells';
import type { PdfNode } from './pdfCells';
import type { InvoiceView } from './view';

type Row = InvoiceView['rows'][number];
type Width = string | number;

export interface ItemColumns { head: PdfNode[]; rows: PdfNode[][]; widths: Width[]; }

const QTY_WIDTH = 52;
const UNIT_PRICE_WIDTH = 78;
const AMOUNT_WIDTH = 105;
const WIDTHS_BODY_SIZE = 9.5;
const HALF_LINE = 0.58;

function hasQuantities(view: InvoiceView): boolean {
  return view.rows.some((row) => row.quantity !== undefined);
}

function widthFor(width: number, layout: InvoiceLayout): number {
  return width * Math.max(layout.bodySize / WIDTHS_BODY_SIZE, 1);
}

function amountCell(row: Row): PdfNode {
  return { text: row.amount, alignment: 'right' };
}

function numberCell(text = ''): PdfNode {
  return { text, alignment: 'right', noWrap: true };
}

function descriptionHead(layout: InvoiceLayout): PdfNode {
  return { text: 'DESCRIPTION / ΠΕΡΙΓΡΑΦΗ', bold: true, color: WHITE, fillColor: layout.accent };
}

function quantityColumns(view: InvoiceView, layout: InvoiceLayout): ItemColumns {
  const centred = { margin: [0, layout.bodySize * HALF_LINE, 0, 0] };
  const numberHead = { bold: true, color: WHITE, fillColor: layout.accent, alignment: 'right', noWrap: true };
  return {
    head: [
      { ...descriptionHead(layout), ...centred },
      { text: 'QTY / ΠΟΣ.', ...numberHead, ...centred },
      { stack: ['UNIT PRICE /', 'ΤΙΜΗ ΜΟΝ. (€)'], ...numberHead },
      { ...amountHead(layout.accent), ...centred },
    ],
    rows: view.rows.map((row) => [value(row.description), numberCell(row.quantity?.qty), numberCell(row.quantity?.unitPrice), amountCell(row)]),
    widths: ['*', widthFor(QTY_WIDTH, layout), widthFor(UNIT_PRICE_WIDTH, layout), widthFor(AMOUNT_WIDTH, layout)],
  };
}

/** The amount column width; it narrows from the given width when quantity columns are shown. */
export function amountWidth(view: InvoiceView, layout: InvoiceLayout, withoutQuantities: number): number {
  return hasQuantities(view) ? widthFor(AMOUNT_WIDTH, layout) : withoutQuantities;
}

/** The line table's cells: quantity and unit price get columns once any line has them. */
export function itemColumns(view: InvoiceView, layout: InvoiceLayout, withoutQuantities: Width): ItemColumns {
  if (hasQuantities(view)) {
    return quantityColumns(view, layout);
  }
  return {
    head: [descriptionHead(layout), amountHead(layout.accent)],
    rows: view.rows.map((row) => [value(row.description), amountCell(row)]),
    widths: ['*', withoutQuantities],
  };
}
