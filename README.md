# @dloizides/invoice-core

Invoice logic for local-first apps: gap-free numbering, VAT rules, JSON layouts, PDFs with selectable Greek text, yearly schedules, credit notes and a quarter CSV export. Holds no file access: every function takes an `InvoiceStorage`.

```ts
import { createMemoryStorage, issueInvoice } from '@dloizides/invoice-core';

const storage = createMemoryStorage({ 'company.json': companyText, 'clients/acme.json': clientText });
const { number, pdfPath } = await issueInvoice(storage, {
  clientId: 'acme', period: '2030-09', date: '2030-10-08', amounts: ['1234.50'], draft: false,
});
```

## Storage

`@dloizides/folder-store` implements this in the browser. Otherwise implement `InvoiceStorage` (`src/storage.ts`) for your platform: `readText`, `readBytes`, `list`, `writeNew` (must refuse an existing file with an error named `StorageExistsError`), `replace`, `remove`, `withLock`. Number claims run inside `withLock(NUMBER_LOCK, ...)`, so a browser implementation should back it with Web Locks.

## Folder format

```
format.json                               {"version": 1}
company.json                              name, addressLines, regNo, vatNumber, bank, iban, bic, logo?, layout?
clients/<id>.json                         name, addressLines, taxLines, vatNumber, vatRule, paymentTermsDays, description, layout?
rules/<id>.json                           optional; overrides or adds to BUILT_IN_RULES
layouts/<name>.json                       optional; overrides or adds to BUILT_IN_LAYOUTS
schedules/<clientId>-<year>.json          12 months, each a draft until issued
invoices/<year>/<number>/invoice.json     immutable record
invoices/<year>/<number>/<number>.pdf     the PDF; never replaced
invoices/<year>/<number>/status.json      payment date; the only file here that may change
bills/<year>/<supplier>-<number>/bill.json  a received bill and its `edits`; the folder keeps its name after an edit
bills/<year>/<supplier>-<number>/bill.pdf   its PDF, never changed; payment proofs are in proof/
inbox/<id>/receipt.json                   a collected receipt: state, source, values read, link
inbox/<id>/original.<ext>                 its file, unchanged; none for a mail to download from the supplier
bank/personal.json                        earlier kind of each personal line, and the owner's repayments
```

`migrateLegacyFolder` moves `<year>/<number>.json` + `.pdf` into `invoices/`, never overwriting. Until then `nextNumber` counts both places.

## Layouts

A layout is plain data (`InvoiceLayout`): margins, sizes, three colours, title alignment, optional `style` (`plain` or `boxed`). Built in: `standard` (boxed, the default), `classic`, `compact`. `parseLayout` refuses unknown fields, so a layout cannot carry a script. An unknown name is refused and named.

## Rendering

`renderInvoicePdf` uses pdfmake 0.2.12 and its bundled Roboto, loaded on first use. Pass `render` in the options to replace it.

## Numbers

Invoices number `2030-001`, credit notes `CN-2030-001`, each gap-free per year of their date. `issueDueMonths` dates each invoice on the day it issues; have your accountant confirm that suits your jurisdiction. Built-in VAT rules are not tax advice.

## Opening a folder

`openDataFolder` returns `New` (empty; format written), `Existing`, `Legacy` (ours but no format; call `migrateLegacyFolder`) or `Foreign` (unrelated files; nothing written, ask the user).

## Conflicts

`findFolderConflicts(storage, year)` reports sync-conflict copies, one number written twice and unreadable records, in both layouts. Issuing refuses while the year holds any and names each path; the user removes the copy. Operating system files are ignored.

## Year pack

`exportYearPack(storage, year, today)` builds the accountant's zip: a folder per month, `summary-<year>.xlsx`, and a `missing.csv` in each month with gaps. `yearPackPreview(storage, year, today)` gives, before saving, the dates the statements cover, the numbers of the year and of each month, and every gap with what to open. The same gap list makes each `missing.csv`; a gap with no known date is in one at the top of the zip. Replaced invoices and drafts are left out.

## Bills

`addBill` files a received bill and `updateBill(storage, dir, input)` corrects its details. The folder name is only where the bill was first filed: read supplier, number and year from `bill.json` (`readBill`, `listBills`). A number is used once per supplier, across all years.

## Receipt inbox

`addInboxFiles` keeps receipts in `inbox/` and `matchReceipts` links each one that has exactly one sure bank line; it also runs after every `importStatement`. Pass null for a value that was not read. Show `suggestions` for the rest, and call `matchReceipts` again after `saveReceiptValues`. A removed receipt comes back (`isBroughtBack`) when its file is added by hand, never by mail. A mail with `senderVerified: false` is never linked by the matching, only by hand; `isSenderVerified(receipt)` says when to show that the sender is not verified.

## Owner's personal purchases

`markPersonal` takes a purchase off the missing list and adds it to `readOwnerDebt(storage).owedCents`; repayments lower it.

## Payment status

`markPaid`, `markUnpaid` and `readPaymentStatus` use `status.json` only. `paymentStateOf(record, status, today)` gives paid, unpaid or overdue; overdue starts the day after the due date, and no payment terms means never overdue.
