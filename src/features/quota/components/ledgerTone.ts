import type { LedgerTone } from '../ledgerModel';

/** Bar colors answer one question: does what is left last until the reset? */
export const LEDGER_TONE_COLOR: Record<LedgerTone, string> = {
  good: 'var(--viz-success)',
  warn: 'var(--amber-color)',
  low: 'var(--error-color)',
};
