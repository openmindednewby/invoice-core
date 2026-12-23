const PREFIX = /(?:CN-|[A-Z][A-Z0-9]{2,5}-)/.source;
const YEAR_AND_SEQUENCE = /\d{4}-\d+/.source;
const YEAR_AND_SEQUENCE_NOT_DATE = /\d{4}-(?!\d{1,2}-\d{1,2}\b)\d+\b/.source;
const NO_PREFIX_BEFORE = /(?<![A-Z0-9]|[A-Z][A-Z0-9]*-)/.source;

/** The whole shape of an issued number: 2030-001, ACM-2030-001 or CN-2030-001. */
export const NUMBER_SHAPE = new RegExp(`^${PREFIX}?${YEAR_AND_SEQUENCE}$`);

/** Finds issued numbers in upper-case free text; a number after an unknown prefix is skipped, never cut down to its bare part. */
export const NUMBER_IN_TEXT = new RegExp(`${NO_PREFIX_BEFORE}${PREFIX}?${YEAR_AND_SEQUENCE_NOT_DATE}`, 'g');
