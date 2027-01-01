// Normalises Indian mobile numbers to Meta's wa_id format (91XXXXXXXXXX).

export function normaliseIndianMobile(input: string | null | undefined): string | null {
  if (!input) return null;
  let digits = input.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  if (digits.length !== 12 || !digits.startsWith("91")) return null;
  // Indian mobiles start with 6–9.
  return /^91[6-9]\d{9}$/.test(digits) ? digits : null;
}
