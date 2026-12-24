import type { VatRule } from './types';

/** The Cyprus standard-rate rule; the only one that lets a client have no VAT number. */
export const CY_DOMESTIC_RULE_ID = 'cy-domestic-19';

const CY_DOMESTIC_19: VatRule = {
  id: CY_DOMESTIC_RULE_ID,
  ratePercent: 19,
  labelEn: 'VAT',
  labelEl: 'ΦΠΑ',
  rateTextEn: '19%',
  rateTextEl: '19%',
  noteEn: '',
  noteEl: '',
  source: 'Cyprus VAT Law 95(I)/2000, standard rate',
  reviewedByAccountant: false,
};

const CY_TO_EU_B2B_SERVICES: VatRule = {
  id: 'cy-to-eu-b2b-services',
  ratePercent: 0,
  labelEn: 'VAT',
  labelEl: 'ΦΠΑ',
  rateTextEn: 'Reverse charge',
  rateTextEl: 'Αντίστροφη επιβάρυνση',
  noteEn: 'Reverse charge: VAT is payable by the recipient, Art. 196 Directive 2006/112/EC.',
  noteEl: 'Αντίστροφη επιβάρυνση: ο ΦΠΑ οφείλεται από τον λήπτη, άρθρο 196 Οδηγίας 2006/112/ΕΚ.',
  source: 'Directive 2006/112/EC Art. 44, 196, 226(11a)',
  reviewedByAccountant: false,
};

const CY_EXEMPT: VatRule = {
  id: 'cy-exempt',
  ratePercent: 0,
  labelEn: 'VAT',
  labelEl: 'ΦΠΑ',
  rateTextEn: 'VAT exempt',
  rateTextEl: 'Απαλλάσσεται',
  noteEn: 'Exempt from VAT under Cyprus VAT Law 95(I)/2000, section 26 and Seventh Schedule.',
  noteEl: 'Απαλλάσσεται από ΦΠΑ βάσει του άρθρου 26 και του Έβδομου Παραρτήματος του περί ΦΠΑ Νόμου 95(I)/2000.',
  source: 'Cyprus VAT Law 95(I)/2000, section 26 and Seventh Schedule',
  reviewedByAccountant: false,
};

/** The built-in VAT rules by id; a rule file in the data folder overrides them. Not tax advice. */
export const BUILT_IN_RULES: ReadonlyMap<string, VatRule> = new Map([
  [CY_DOMESTIC_19.id, CY_DOMESTIC_19],
  [CY_TO_EU_B2B_SERVICES.id, CY_TO_EU_B2B_SERVICES],
  [CY_EXEMPT.id, CY_EXEMPT],
]);
