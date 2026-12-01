import { LedgerError } from "./errors.js";

export const MAX_AMOUNT_PAISE = 1_000_000_000;

export function toPaise(rupees: number): number {
  if (!Number.isFinite(rupees)) throw new LedgerError("Amount must be a number.");
  const paise = Math.round(rupees * 100);
  if (Math.abs(rupees * 100 - paise) > 1e-6) {
    throw new LedgerError(`Amount ${rupees} has more than two decimal places.`);
  }
  if (paise <= 0) throw new LedgerError("Amount must be greater than zero.");
  if (paise > MAX_AMOUNT_PAISE) throw new LedgerError("Amount is too large.");
  return paise;
}

export function toRupees(paise: number): number {
  return paise / 100;
}

const formatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatINR(paise: number): string {
  return formatter.format(paise / 100);
}
