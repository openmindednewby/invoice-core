# Changelog

## 0.48.0

- A plan paid by gross may name another gross for single months: `pay.otherGross`, a list of `{ period, grossCents }`. It replaces the gross of that month and its `PayMonth` has `otherGross: true`. Left out, nothing changes (INV-PAYSLIP-1 "Payroll documents").
- `payPlanErrors` refuses an entry on `pay.otherGross.<index>.period` or `.grossCents`: no real month, no amount above 0, outside the plan, also a double month, or there more than once. A budget cannot have it.
- A paid month keeps its stored amounts, also when its other gross changes. `otherGrossOf` gives the entries of any plan.

## 0.47.0

- `PersonSalary` accepts `holidayFundGrossCents`, the part of the year's gross that has the holiday fund, for a year in which the fund starts or stops. Given, it is used instead of `holidayFundEnabled`; below 0 or above the gross, `taxReserve` refuses it on path `salaries`. The other funds stay on the whole gross. Left out, nothing changes (INV-PAYROLL-1 "Employees, salaries and budgets").
- `taxReserve` caps the holiday fund by the year (12 monthly caps) and `payMonths` caps each month, so the two differ when a month is above the monthly cap; each month also rounds its employer share on its own.
- `salaryCost` has the same part as an optional fourth argument.
- `textCell` is exported: it quotes a CSV text cell and defuses a leading formula character.

## Unreleased

- `savePayPlan` and `deletePayPlan` accept what the caller read (`PayPlanRead`: the plan and the stored paid months). When either changed since, nothing is written and the `InvoiceError` has the path `STALE_PAY_PLAN_PATH`. Without it nothing changes (INV-PAYROLL-1 "Employees, salaries and budgets").
- `budgetUse` gives what is paid and left of a budget and the month it runs out; less than 1.00 left is used up.
- `salaryMonthAmounts` gives what is paid, open and due of a month and of its net and contributions. `salaryYearTotals` also takes the months of several people, `null` for every year, and today for `dueCents`.
- `normalPayMonth` gives a month that is neither double nor the last, also for a budget saved without its gross. `payMonthRates` gives the employee and employer rates of a month and their year.

## 0.44.0

- `src/payroll` (INV-PAYROLL-1 "Employees, salaries and budgets"): `savePayPlan`, `readPayPlans` and `deletePayPlan` keep one plan per person in `payroll/`, with a typed gross or a budget and its number of months; `payPlanErrors` names each wrong field.
- `payMonths` calculates gross, contributions, net and employer cost of every month in cents, with double months and the monthly insurable cap. A budget runs until its money is used up. It holds no income tax.
- A paid month keeps its amounts and the plan keeps its gross (`withKeptGross`): a changed budget moves the last month. Before any payment the gross follows the budget. A person with linked payments cannot be deleted.
- `linkSalaryPayment` and `unlinkSalaryPayment` link bank lines to the net or the contributions of a month, in `payroll/payments/payments.json`; `readSalaryPayments` reports a damaged file. A link above the bank line, or above what is still open for the month, is refused.
- `salaryMonths` gives each month its state (planned, due, part paid, paid) and names linked bank lines that are gone; `salaryYearTotals` splits the cost of a year in paid and unpaid.
- `salarySuggestions` matches salary and tax payment lines to open months that started on or before the line; more than one choice is a question.
- `auditSummary` and `taxReserve` accept `salaries`, each person taxed and capped alone. `auditSummary` also accepts `salaryLines` (from `linkedSalaryLines`): the linked cents are not an expense, the rest of the line is. Without them the results are unchanged.
- `salaryCost` has an optional third argument to leave out the holiday fund.

## 0.43.1

- A bank import no longer stores one payment twice when two statement files space its text differently (`Auth 378036`, `Auth378036`); date, amount, balance and reference must still match (INV-COSTSUM-1 "Total expenses for the accountant").

## 0.43.0

- `editInvoice` accepts `vatRule`: a changed rule recalculates VAT, total and PDF and is logged as an edit; present but `undefined`, the invoice drops its own rule and the client's applies; left out, the invoice keeps its rule. An unknown id refuses on path `vatRule`. Sent invoices, credited invoices and credit notes are still refused (INV-EDIT-VAT-1 "Changing the client of an issued invoice keeps the old VAT").

## Unreleased

- The PDF prints quantity and unit price in two columns in every layout once any line has them; a line without them leaves both cells empty. With no quantity on any line the PDF is unchanged (D-IR3-1 "Two columns").
- `InvoiceView` rows carry an optional `quantity` with the formatted `qty` and `unitPrice`.

## 0.41.0

- A final invoice no longer needs a client VAT number when its VAT rule is `cy-domestic-19`; every other rule still refuses a blank one on path `client.vatNumber` (INV-NOVAT-1 "Clients without a VAT number").

## 0.38.0

- `InvoiceRequest.vatRule` (optional) picks the VAT rule for one invoice; preview, draft, issue and edit use it over the client's `vatRule`, and the record keeps the rule used. Left out, the client's rule applies as before. An unknown id refuses on path `vatRule` (INV-PREVIEW-LAYOUT-1 "Preview follows the chosen layout", D-PL-4).
- Built-in rule `cy-exempt`: 0%, prints "VAT exempt" / "Απαλλάσσεται" with a note citing Cyprus VAT Law 95(I)/2000, section 26 and Seventh Schedule; not yet reviewed by an accountant.

## 0.37.0

- `renderPreviewPdf(storage, request, options?)` renders a draft in its layout while it is edited: zero or unreadable amounts print as 0.00 and a blank period does not block; company, client, rule and layout errors still refuse. `renderDraftPdf` and issuing are unchanged (INV-PREVIEW-LAYOUT-1 "Preview follows the chosen layout").
- `checkParties` (internal) holds the party checks of `checkRequest`.

## 0.36.0

- `answerLine` answers one bank line by hand with a kind, category and optional proof answer (`RuleProof.Personal`, `RuleProof.BankLine`); scope `AnswerScope.OnlyThisLine` writes no payee rule, `AnswerScope.AllFromPayee` saves the rule with its proof and answers the payee's other open lines; returns the answer id and lines covered.
- `answerCoverage` counts the lines an all-lines-from-payee answer would cover, before saving.
- `undoAnswer` takes an answer back (line, rule, covered lines); `lastAnswerOf` finds the latest answer of a line.
- `PayeeRule.proof` (optional): imports and `applyMapping` give the rule's open lines its proof answer; rules without it behave as before.
- `setLineKind` takes an optional scope; left out it maps the payee as before.
- `ProofKind.BankLine`: the proof link of a line whose bank line is its proof.
- Year pack: a line whose bank line is its proof (one-time answer or payee rule) keeps that proof and is no gap.

## 0.34.0

- Receipts carry `billedTo` and `cardLast4`; one billed to someone else, or paid by a card that is not a company card (`cardLast4s` in company.json, or digits in the bank text), is not a fit: reasons `billed-to-someone-else` and `paid-with-another-card`.
- New receipt state `set-aside` with `setAsideReceipt` and `moveBackReceipt`; a set-aside receipt is never offered for a bank line.
- `linkPaidIncome` links an income line to the one unpaid issued invoice of that amount issued 0 to 90 days before and marks it paid; `incomeCandidates` lists the candidates; statement import runs it.
- `cardDigitsOf` and `isCompanyName` exported.

## Unreleased

- `undoReceiptLink(storage, id, expected?)` takes the link the screen showed (`account`, `key`, `by`) and refuses when the receipt is linked another way by now (INV-YEARPACK-1 "Year pack for the accountant").
- `isOsFile(name)` is exported, so an app reading a folder itself can skip `desktop.ini`, `Thumbs.db` and `.DS_Store` (INV-YEARPACK-1 "Year pack for the accountant").
- Edit a saved bill (INV-BILL-EDIT-1 "Edit the details of a saved bill"):
  - `updateBill(storage, dir, input)` corrects the details in `bill.json` with the checks of `addBill`, and refuses an issue date after the paid date of a paid bill. The folder, PDF, proofs, paid state and unknown fields stay. Each edit is added to `edits` in `bill.json` as `{ at, fields, before }`, in the field names and euro amounts of the file; no change writes nothing.
  - `addBill` and `updateBill` refuse a number another bill of the same supplier has, with an issue date in the same year, read from every `bill.json`; a supplier may start its numbers again each year. An edit that leaves supplier, number and issue year alone is not refused for a bill that already shares them. `addBill` files under `<folder>-2`, `-3` ... when the folder name is taken by a bill with another number.
  - The zips of one bill, of bills and of costs, and the year pack, name a bill's folder after its supplier, number and year now, not after its folder in `bills/`.
  - Saving a bill keeps unknown fields inside `payTo`.
- Additions for the app screens (INV-YEARPACK-1 "Year pack for the accountant"):
  - `ReceiptMail.senderVerified` (optional) is stored with the receipt. A receipt whose mail has it `false` is never linked by the matching: it stays waiting with its suggestions, and `linkReceipt` by hand still links it. Missing counts as verified, so 0.28.0 folders read and match as before. `isSenderVerified(receipt)` tells the app when to show "Sender not verified".
  - `recordRepayment(storage, date, amountCents, options)` and `recordRepaymentLine(storage, target, options)` take `{ id, lines }`. `lines` names the personal lines repaid, stored as `covers` in `bank/personal.json`; the amount must be what is left on them, and a repaid line is refused. Without `lines` the oldest are cleared first. The same `id` records once, and is refused after its repayment is cancelled.
  - `readOwnerDebt` also returns `purchases` (date, shop, amount and what is left of each line; a personal refund first lowers the purchases of its shop, then the oldest) and `history` (each repayment with the lines its money went to). `owner-owes-<year>.csv` gains the column `covers`.
  - `enteredCosts(storage, receiptId, line)` gives the expenses and bills that may already hold the cost, each with `linked` and `amountDiffers` (total or currency), and the folders that cannot be read.
  - `linkReceipt` with `{ record: null }` no longer reads the other expenses and bills.
  - `prefillExpenseFromText` also returns `shopGuess`, from the first line under any "Receipt" heading when it reads as a name, and `currency`, when the text names exactly one. A bare "$" gives none. `ReceiptValues.shopGuess` keeps the guess for the owner to confirm; a link files the confirmed `supplier`, else the payee of the bank.
- Year pack preview data (INV-YEARPACK-1 "Year pack for the accountant"), existing fields unchanged:
  - `yearPackPreview` also returns `documentCount`, `lineCount`, `gaps`, `gapsByReason`, `paidNotInBank`, `byKind` and `byCategory` (the figures of `auditSummary`), and `months`: all twelve, each with sales, purchases, bank lines, proof needed and found, `MonthCoverage` and its gaps. Coverage counts from the first bank line of each account: a month before it is `before-first-line`, and the current month covered up to today is `so-far`.
  - A gap has a `GapReason`, date, name, amount, the `path` of a missing file or unreadable record, and `open`: the bank line, expense, bill or invoice to open, or null.
  - The preview, `missing.csv` and the new `gap` column of the summary use one list. A missing file is named once, in the first month that needs it. An unreadable record is now in `missing.csv` too, as `unreadable-record`; one with no known date is in a `missing.csv` at the top of the zip.
- Matching: when two waiting receipts would link one expense or bill to two lines, neither is linked and both are suggested as `AlreadyEntered`.
- Receipt inbox and matching (INV-YEARPACK-1 "Receipt inbox and matching"), no new dependency:
  - `addInboxFiles(storage, files, options)` keeps each PDF, PNG or JPG unchanged in `inbox/<id>/` with its source, time and read values (each may be null), never twice by bytes or by mail id plus part id, then matches. `addDownloadMail` / `closeDownload` list a supplier mail that has no file. `saveReceiptValues`, `removeInboxReceipt`, `listInbox`, `readInboxReceipt`.
  - Adding the file of a removed receipt by hand (`mail: null`) puts it back in waiting with its stored original, values and undone pairs; `AddedReceipt.isBroughtBack` says so. The same file or mail part arriving by mail stays removed.
  - `matchReceipts(storage)` files a receipt as an expense and links it when one open purchase has the same cents, a date within 5 days and a known currency, and no other waiting receipt fits that line. The rest get up to five `suggestions`, each with a `SuggestionReason`. `undoReceiptLink` undoes and remembers the pair, and refuses when the expense it made changed.
  - A cost already entered is never filed again by itself: the same file on an expense or bill links that record, and an unlinked record of the same amount, issued or paid up to 60 days before or 5 days after, is returned in `existing`. `linkReceipt(storage, id, line, choice)` takes `{ record }` for that record or `{ record: null }` for a new expense, and refuses without a choice when one exists.
  - A receipt whose bank line the owner unlinked, or linked to something else, reads as waiting; its expense stays.
  - A run stopped halfway is finished by the next `matchReceipts`.
- `importStatement` runs the matching after the import and returns it in `matching`; a failure there is in `matching.problems` and the import stands.
- What the owner owes the company: `markPersonal`, `undoPersonal`, `recordRepayment`, `recordRepaymentLine`, `cancelRepayment` and `readOwnerDebt`, stored in `bank/personal.json`. The year pack gains `owner-owes-<year>.csv` when there is anything to list; its other files and counts stay the same.
- Year pack for the accountant (INV-YEARPACK-1 "Year pack for the accountant"), no new dependency:
  - `exportYearPack(storage, year, today)` returns `year-pack-<year>.zip`: one folder per month with `sales/`, `purchases/` and `bank/<account>/`, a `missing.csv` where a month has gaps or missing files, and `summary-<year>.xlsx`. Documents go in the month of their own date; the payment date is the date of the linked bank line. Each document's amounts appear once; a document of another year is marked with its year. Also returns `gapCount` and `missingFiles`.
  - A gap is a line to review, a line with no document or with an invoice number that was never issued, an expense with no receipt, or a missing file. A document marked paid that no bank line shows gets a note. A statement of a quiet month is in the zip too.
  - `yearPackPreview(storage, year, today)` gives `gapCount`, `missingFiles` and, per account, the dates the statements cover (`ranges`), the dates they do not (`uncovered`) and `lastLineDate`.
- `importStatement` keeps the day each statement file was first imported in `bank/<account>/statements.json` (`now` option, default the clock); a statement covers no day after it. A statement with no import day covers up to its own last bank line. A different file for the same period is kept beside the first as `<from>_<to>-2.<ext>`.
- A date such as 2026-11-06 in the bank text is no longer read as an invoice number; `readLedger` drops such a number from lines already stored.
- `readLedger` throws an `InvoiceError` naming the file when `lines.json` is damaged.
- A line linked to files is always proven.
- `readLedger` sets `invoicesIssued` on a line whose bank text names invoices (never stored). `proofMissing`, `missingProof`, `bankProofPack` and `auditSummary` no longer count such a line as missing proof when all its invoices are issued, and do count it when one is not and no file is linked.

## 0.24.0

- Invoice without period (INV-NOPERIOD-1 "Invoice without period"): optional `Client.periodShownEnabled` (default true); when false the PDF leaves out the "Period / Περίοδος" row in every layout, for invoices and credit notes. `clientShape` refuses a non-boolean value; `InvoiceView.periodShown` carries it.

## 0.23.0

- Bill account name (INV-BILL-PAYTO-1 "Bill account name field and PDF drag and drop"): `PayTo.accountName` is optional; `billFromJson` reads it when set and leaves it out when blank, so old bill.json files still read; `paySheet` gives it as the payee and falls back to the supplier when blank.

## 0.21.0

- Recurring billing from an old invoice (INV-RECUR-2 "Recurring billing from an old invoice"), no new dependency:
  - `planFromInvoice(record, cadence, endPeriod, createdAt?)` returns a `RecurringPlan` (id `from-<number>`, own copy of the lines, first period one cadence after the invoice); `Cadence` enum (monthly, quarterly, yearly).
  - `nextPeriod(plan, existing)` returns the first plan period the client has no invoice or draft for, or null past `endPeriod`; `draftForPeriod(plan, period)` and `repeatInvoice(record)` return unnumbered drafts (`InvoiceRequest`, `draft: true`) with the date and every "Month YYYY" text (English, Greek nominative or accusative) moved forward.
  - `readPlans`, `savePlan`, `deletePlan` store plans as `recurring/<id>.json`; helpers `shiftPeriodText`, `addMonthsToPeriod`, `addMonthsToDate`, `monthsBetween`, `cadenceMonths`, `recurringPlanPath`, `RECURRING_DIR`.

## 0.16.0

- Tax rules and reserve (INV-TAX-1 "Tax reserve per year"), no UI:
  - `TAX_RULES_CY_2026` and `taxRulesFor(year)`: the Cyprus 2026 rule set (corporate tax, dividends, VAT, filing, deadlines, personal bands, payroll, compliance) with `sources`. Every value is a `SourcedValue` (`value`, `verified`, `sourceIds`, `note`, `alternatives`); `verified` is true only when a primary page that was read is cited. Where sources disagree every value is kept in `alternatives` and the value is unverified (D-TAX-3).
  - `taxReserve({ year, incomeCents, expensesCents, vatChargedCents, vatReclaimableCents, plannedDividendsCents, plannedSalaryCents })` (each amount defaults to 0) returns corporate tax, VAT owed, dividend cost, salary cost (employer funds plus amounts withheld), reserve, safe to spend and the source ids used; null for a year with no rule set. `highestCost` takes the dearer of conflicting values, so the reserve is never short.
  - `salaryCost`, `incomeTaxCents`, enums `PayCap`, `RuleStatus`, `SourceType`.

## 0.15.0

- Bank statement import (INV-BANK-1 "BOC statement import"), no new dependency:
  - `parseBocExport(bytes)` reads a Bank of Cyprus TransactionHistory xlsx (sheet `Activity_report_SIMPLE`); `parseBocRows(rows)` reads rows from any reader. Header block plus every line, amounts in signed cents (credit +, debit -). `readXlsxRows` is the built-in xlsx reader (zip + `DecompressionStream('deflate-raw')`).
  - `importStatement(storage, statement, { fileName, bytes, directors })` stores lines in `bank/<account>/lines.json`, keeps the original under `bank/statements/<account>/<from>_<to>.<ext>` and returns `added` and `alreadyImported`. `lineKey` = account plus bank reference, else a hash of date, amount, description and balance; a repeated key inside one statement gets `#2`, `#3`.
  - `classifyLine` sorts each line into a `LineKind`: Commission - Fee is a bank fee (`bank-charges`); a learnt payee rule; a credit from a director is owner money in; `Transfer-Internet-Debit Invoice <n>` is the payment of bill `<n>` (linked to the filed bill when one exists); a card purchase is an expense awaiting review; anything else is To review. `setLineKind` records the owner's choice and learns it for the payee (`bank/payee-rules.json`).
  - `linkProof` / `unlinkProof` link a line to an expense, bill or invoice; `missingProof(lines, month)` lists expense, bill-payment and income lines without a proof file.
  - `bankProofPack(lines, month, categories)` gives the month CSV (date, description, kind, category, amount, proof or MISSING, statement) and the statement files.

## 0.14.1

- `createZip`, `crc32`, `ZipEntry` now come from `@dloizides/utils/zip` (^1.13.0) and are re-exported unchanged; `src/bills/zip.ts` removed (INV-EXTRACT-2 "Extraction leftovers after INV-EXTRACT-1").

## 0.14.0

- `loadSendDraft(storage, number, now)` builds the default email of an issued document: To and Cc from `contacts/<client>.json`, the filled template (unknown placeholders kept visible, `fillKeepingUnknown`), the Cyprus-clock greeting, the signature (`signBody`), From, PDF present, `sentOn`, last logged send and an open may-have-gone time. `isRepeatSend` says whether it went before. Moved unchanged from invoice-web so the web app and invoice-cli compose the same email (INVOICE-FU-17).
- Greetings (`GreetingKind`, `withTimeGreeting`, `applyGreeting`, `greetingOf`, `greetingForTime`, `greetingText`, `cyprusHour`, `GREETINGS_IN_ORDER`) moved unchanged from invoice-web.
- May-have-gone marker `send-uncertain/<number>.json`: `markUncertainSend`, `readUncertainSend` (a damaged file still counts as open), `clearUncertainSend`, `uncertainSendPath`; same file format the web app writes.

## 0.13.0

- Bills saved with only the total: `vatSplitMissing(bill)` is true when net, VAT and not subject to VAT are all zero; such a bill is accepted instead of refused (D-AWAY-INV-5).
- `endRecurring(storage, id, endMonth)` stops a recurring expense after a month; the expenses it already added stay (D-AWAY-INV-6).
- `skipRecurringMonth(storage, id, month)` records a deleted month (`skippedMonths`) so `runRecurring` never adds it again (D-AWAY-INV-7).
- `costsCsv` fills the reclaimable VAT of a bill: its VAT when the supplier VAT number is set, else 0.00 (D-AWAY-INV-8).

## 0.12.0

- Company expenses (`expenses/<year>/<date>-<supplier>/expense.json`): `addExpense`, `listExpenses`, `readExpense`, `saveExpense`; how paid (`PaidFrom`: company card, company bank, cash, own money); net, VAT, rate (19/9/5/0/none), reclaimable.
- Receipts into `receipt/` (`addReceipt`, `receiptMissing`); pay-back of own-money expenses (`toPayBack`, `payBackTotal`, `markPaidBack`, `markNotPaidBack`).
- Nine editable categories in `expenses/categories.json` (`readCategories`, `addCategory`, `renameCategory`); `prefillExpenseFromText` (date, VAT number, split, rate; reclaimable when a VAT number is found).
- Recurring expenses in `expenses/recurring.json` (`addRecurring`, `listRecurring`, `runRecurring`): one expense per missed period, optional end month, no catch-up cap.
- `costsCsv` and `exportCostsZip` join bills and expenses in one CSV with the VAT split and reclaimable VAT.
## 0.11.0

- Billing plan per client: `prepareSchedulePlan` saves `plan` (from, until, monthly amount, amount basis) in `schedules/<client>-plan.json` and prepares one draft per month from..until across years; months another schedule, an issued invoice or a caller draft holds are skipped; a new amount changes only drafts; drafts after the end month are dropped. `planPeriods`, `planId`.
- `AmountBasis` (VAT included or before VAT) on a plan month: VAT included issues net = round(gross / (1 + rate), 2) and VAT = gross - net, so the total is the entered amount (`splitGross`, `netLinesFromGross`, `scheduleMonthTotals`, `InvoiceRequest.grossTotal`). Old schedules load unchanged.

## 0.10.0

- `fieldErrorsOf(error)` returns an error's field list, or one entry with its message; `hasFieldErrors(error)` tells whether an error carries a field list (moved from invoice-web).


## 0.9.0

- Bills to pay (`bills/<year>/<supplier>-<number>/`): `listBills`, `readBill`, `addBill` (copies the PDF, writes `bill.json`, refuses parts that do not add up), `prefillBillFromText` (number, date, VAT split, IBAN, SWIFT from PDF text).
- Proof of payment: `addProof` (PDF/PNG/JPG into `proof/`, never overwrites), `markBillPaid`, `markBillUnpaid`; `billState`, `billTotals` (overdue only with a due date), `sortBills`, `paidWithoutProof`, `paySheet`.
- Export: `billsCsv` with the VAT split, `exportBillZip`, `exportBillsZip` (date range + CSV), store-only `createZip` and `crc32`.
## 0.8.0

- Email signature in `email-templates/settings.json`: `readEmailSignature`, `saveEmailSignature` (blank = none); saving the signature or the sender address keeps the other.
- `fillEmailSignature` fills the template placeholders in a signature and refuses an unknown one.
- `appendSignature` puts the signature under a body after one blank line, in the body's line ending, and never adds it twice.

## 0.6.0

- Contacts per client in `contacts/<clientId>.json`: `readContacts`, `saveContacts`, `addMissingContacts`, `isValidEmail`, `RecipientKind`.
- Email templates in `email-templates/`, per kind with an optional per-client override, Greek built-ins (`BUILT_IN_EMAIL_TEMPLATES`), placeholders `{number}` `{period}` `{total}` `{dueDate}` `{clientName}` `{companyName}`; an unknown placeholder is refused. The sender address is stored in `email-templates/settings.json`.
- `sendInvoice` sends an issued invoice through a `MailSender` port, appends to `sends.json` and marks it sent; a resend keeps the first sent date. `SentNotRecordedError` means the mail left but recording it failed.
- `readSendHistory` flags a send whose PDF differs from today's file. `sends.json` is not reported as a sync-copy conflict.

## 0.5.0

- New built-in layout `standard`, now `DEFAULT_LAYOUT`: accent rule under the header, bill-to and details in one framed shaded box (muted labels, bold values, period Greek first), bordered line table with three empty rows, totals in the amount column with a framed shaded total. Reverse charge note, due date and reference stay.
- `InvoiceLayout.style` (`LayoutStyle.Plain` or `LayoutStyle.Boxed`, optional, plain when absent).
- Every layout prints "Account Name / Δικαιούχος" (the company name) in the payment details and keeps the AMOUNT head on one line.

## 0.4.0

- `editInvoice` edits an issued invoice that was not sent: same number, record and PDF replaced in place, each edit logged in `edits.json` (`readEditLog`, `isEdited`). Number and kind cannot be edited, the date stays in the number's year, and an invoice with a credit note or a sent date is refused (`InvoiceSentError`, `isInvoiceSentError`).
- `markSent`, `markUnsent` and `readSentStatus` keep a sent date in `status.json`; `markUnsent` is refused while the invoice is paid.
- `markPaid` and `markUnpaid` merge into `status.json`, so the sent date survives them.
- `edits.json` is no longer reported as a sync-copy conflict.

## 0.3.0

- A number folder left empty by a failed write no longer uses up its number; the retry takes it.
- `FolderConflictKind` gains `MissingRecord`, `MissingPdf` and `DuplicateScheduleMonth`. The last two are reported but do not block issuing, so they can be fixed by a reprint or a credit note.
- A corrupt logo is refused before the number lock; a render that never finishes rejects after `renderTimeoutMs` (default 60 s).
- `issueDueMonths` reports a month with a record as issued, with `errors` if its PDF or the schedule save failed; such a month can no longer be edited.
- `reprintInvoice` replaces a 0-byte PDF.
- The last credit note of an invoice takes the remaining VAT, so the parts add up; `RenderInput.totals` prints what the record holds.
- `issueInvoice`, `issueCreditNote`, `prepareYearSchedule` and `exportQuarterCsv` refuse a folder that still holds old-layout files; `openDataFolder` reports it as legacy even with a format file.
- `migrateLegacyFolder` finishes an interrupted move on a rerun.
- `formatCents` formats negative amounts.

## 0.2.0

Open a picked folder (`openDataFolder`), payment status in a separate `status.json`, sync-conflict and duplicate-number detection that blocks issuing, and `StorageExistsError` recognised by name so another package can implement the storage.

## 0.1.0

First release: storage interface, numbering, validation, VAT rules, JSON layouts, pdfmake rendering, yearly schedules, credit notes, quarter CSV export, legacy folder migration.
