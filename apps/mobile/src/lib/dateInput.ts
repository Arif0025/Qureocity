// Date fields are typed as DD-MM-YYYY. Once a full, real date is entered the value is
// stored as YYYY-MM-DD (what the database expects); until then the typed text is kept.
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
const DMY = /^(\d{2})-(\d{2})-(\d{4})$/;

export const DATE_INPUT_PLACEHOLDER = 'DD-MM-YYYY';

/** YYYY-MM-DD → DD-MM-YYYY. Anything else (a half-typed date) is shown as it is. */
export function toDmy(value: string | null | undefined) {
  if (!value) return '';
  const match = ISO.exec(value);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : value;
}

/** Keeps digits only and adds the dashes: 18062021 → 18-06-2021. */
export function maskDmy(text: string) {
  const digits = text.replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}-${digits.slice(2)}`;
  return `${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4)}`;
}

/** Typed text → YYYY-MM-DD when it is a complete, real date, otherwise the masked text. */
export function fromDmyInput(text: string) {
  const masked = maskDmy(text);
  const match = DMY.exec(masked);
  if (!match) return masked;
  const iso = `${match[3]}-${match[2]}-${match[1]}`;
  const parsed = new Date(iso + 'T00:00:00Z');
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso ? iso : masked;
}

/** Props for a TextInput whose state holds the YYYY-MM-DD value. */
export function dateInputProps(value: string | null | undefined, onChange: (value: string) => void) {
  return {
    value: toDmy(value),
    onChangeText: (text: string) => onChange(fromDmyInput(text)),
    placeholder: DATE_INPUT_PLACEHOLDER,
    keyboardType: 'number-pad' as const,
    maxLength: 10,
  };
}
