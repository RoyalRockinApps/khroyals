/**
 * Form fees: how a payment can be made (also the database check on form_payments.method;
 * tests/form-payments.test.ts keeps them matched), the usual places it's handed in, and
 * dollars (src/money.ts). No app imports, so tests run it.
 */
import type { PaymentMethod } from '../api/types';
import { dollars, readDollars, type Limits } from '../money';

export const PAYMENT_METHODS: { value: PaymentMethod; label: string }[] = [
  { value: 'cash', label: 'Cash' }, { value: 'check', label: 'Check' }, { value: 'card', label: 'Card' },
  { value: 'online', label: 'Online' }, { value: 'other', label: 'Other' },
];
export const methodLabel = (m: PaymentMethod) => PAYMENT_METHODS.find((x) => x.value === m)?.label ?? m;

/** Where payments are usually handed in; anything else can be typed. */
export const HANDED_IN = ['Front office', 'Teacher', 'Coach', 'Online'];

/** 2500 → "$25.00". */
export const money = dollars;

/** Fees and payments: $0.01 to $100,000. */
export const FEE_LIMITS: Limits = { min: 1, max: 10_000_000 };
/** "25", "$25.50", "1,200" → cents; null if it isn't a fee. */
export const parseDollars = (text: string) => readDollars(text, FEE_LIMITS);
