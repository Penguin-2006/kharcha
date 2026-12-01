import { LedgerError } from "./errors.js";

const VPA_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,255}@[a-zA-Z][a-zA-Z0-9]{1,63}$/;

export function isValidUpiId(value: string): boolean {
  return VPA_PATTERN.test(value);
}

export function normalizeUpiId(value: string): string {
  const trimmed = value.trim();
  if (!isValidUpiId(trimmed)) {
    throw new LedgerError(`"${value}" does not look like a UPI ID. Use the form name@bank, for example asha@okicici.`);
  }
  return trimmed.toLowerCase();
}

export interface UpiLinkInput {
  payeeUpiId: string;
  payeeName: string;
  amountPaise: number;
  note: string;
}

export function buildUpiLink(input: UpiLinkInput): string {
  const params = new URLSearchParams({
    pa: normalizeUpiId(input.payeeUpiId),
    pn: input.payeeName.slice(0, 50),
    am: (input.amountPaise / 100).toFixed(2),
    cu: "INR",
    tn: input.note.slice(0, 80),
  });
  return `upi://pay?${params.toString().replace(/\+/g, "%20").replace(/%40/g, "@")}`;
}
