// The rows of the bank's bulk-payment file (Kotak VPAY layout, 7 Dec 2026): see views/BankFile.tsx.
import type { BankFileSettings, PaymentDetailsReport } from '../services/payroll';

type Row = PaymentDetailsReport['rows'][number];

export const monthName = (period: string) => new Date(`${period}-01T00:00:00Z`).toLocaleString('en-IN', { month: 'long', timeZone: 'UTC' });
export const monthLabel = (period: string) => new Date(`${period}-01T00:00:00Z`).toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
/** "Mohd Nazim ." → "Mohd Nazim": the dot stands in for a missing surname; spaces collapsed. */
export const cleanName = (n: string) => n.replace(/\s*\.\s*$/, '').replace(/\s+/g, ' ').trim();
export const digits = (s: string) => s.replace(/\D/g, '');
export const hasAccount = (r: Row) => digits(r.accountNumber).length > 0 && !r.accountNumber.startsWith('XXXX') && r.ifsc.trim() !== '';
const amountText = (paise: number) => (paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2));

export function fillNarration(template: string, name: string, period: string) {
  return template
    .replace(/\{name\}/g, name)
    .replace(/\{month\}/g, monthName(period).toLowerCase())
    .replace(/\{Month\}/g, monthName(period))
    .replace(/\{yy\}/g, period.slice(2, 4))
    .replace(/\{yyyy\}/g, period.slice(0, 4));
}

/** One bank row, A to Y. */
export function bankRow(r: Row, s: BankFileSettings, payDate: string, period: string): string[] {
  const name = cleanName(r.name);
  const ifsc = r.ifsc.trim().toUpperCase();
  const narration = fillNarration(s.narration, name, period);
  const row = new Array<string>(25).fill('');
  row[0] = s.clientCode; row[1] = s.productCode; row[2] = ifsc.startsWith('KKBK') ? 'IFT' : 'NEFT';
  row[4] = payDate.split('-').reverse().join('/'); row[6] = s.debitAccount; row[7] = amountText(r.netPayPaise);
  row[8] = 'M'; row[9] = (r.department ?? '').trim(); row[10] = name; row[12] = digits(r.accountNumber); row[13] = ifsc;
  row[23] = narration; row[24] = narration;
  return row;
}

