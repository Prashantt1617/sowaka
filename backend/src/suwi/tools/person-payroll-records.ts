// One person's payroll records beyond the salary itself (30 Nov 2026, generalising "show Vikrant's salary": every
// per-person record on Salary details needs its own lookup, or Suwi guesses from a company-wide list):
//  - person_tax_declaration: their income-tax declaration for a FY (regime, section totals, who entered it) and their
//    uploaded investment proofs, through the same services as Salary details › Tax declaration
//    (GET /admin/payroll/employees/:userId/tax-declaration) and Investment proofs (?userId=).
//  - person_fbp: their flexible benefit plan for a FY: the split in force and the FBP bills they uploaded
//    (GET /admin/payroll/employees/:userId/flexible-split, and FBP requests cut to them).
// Both need payroll access, like the routes. No PAN (a landlord's PAN on a rent proof is never returned).
import { getDeclaration } from '../../services/tds.service';
import { listProofsForHr } from '../../services/employeePayroll.declaration';
import { splitForHr } from '../../services/employeePayroll.split';
import { fbpRequestsForAdmin } from '../../services/fbpAdmin.service';
import { defineTools, rupees, str, SuwiTable } from '../tools';
import { findPerson } from './people';
import { fyOfPeriod } from './payroll-common';

const fyFrom = (v: unknown, today: string) => (typeof v === 'string' && /^\d{4}-\d{2}$/.test(v.trim()) ? v.trim() : fyOfPeriod(today.slice(0, 7)));
const PERSON_PROP = { person: { type: 'string', description: 'Name, employee ID or userId' }, fy: { type: 'string', description: 'Financial year like 2026-27 (default this FY)' } };
const SECTION_LABELS: Record<string, string> = {
  sec80C: '80C', sec80CCD1B: '80CCD(1B) NPS', sec80DSelf: '80D self', sec80DParents: '80D parents', homeLoanInterest: 'Home loan interest (24b)',
  sec80TTA: '80TTA', rentPaidPaise: 'Rent paid (HRA)', otherIncomePaise: 'Other income', previousEmployerSalaryPaise: 'Previous employer salary', previousEmployerTdsPaise: 'Previous employer TDS',
};

defineTools(
  {
    name: 'person_tax_declaration',
    area: 'payroll',
    payroll: true,
    timeoutMs: 8000,
    label: (i) => `${str(i.person) || 'Their'} tax declaration${i.fy ? ` ${i.fy}` : ''}`,
    description: "One person's income-tax declaration for a financial year: regime, declared amounts per section (80C, 80D, HRA rent…), whether they submitted it, and their uploaded investment proofs with status. Give a name, employee ID or userId. For \"show X's tax declaration\", \"which regime is X on\", \"has X uploaded proofs\". For everyone at once use tax_proofs_status.",
    input_schema: { type: 'object', properties: PERSON_PROP, required: ['person'] },
    api: { method: 'GET', path: '/admin/payroll/employees/x/tax-declaration' },
    async run(ctx, i) {
      const p = await findPerson(ctx, i.person);
      const fy = fyFrom(i.fy, ctx.today);
      const [{ declaration }, { proofs }] = await Promise.all([getDeclaration(ctx.userId, p.userId, fy), listProofsForHr(ctx.userId, { fy, userId: p.userId })]);
      const link = { label: `Open ${p.name}'s Salary details`, userId: p.userId, tab: 'salary' };
      const d = declaration as { regime?: string; declarations?: Record<string, unknown>; proofs?: string; status?: string; submittedAt?: Date; updatedAt?: Date } | null;
      const amounts = Object.entries(d?.declarations ?? {}).filter(([k, v]) => SECTION_LABELS[k] && typeof v === 'number' && v > 0).map(([k, v]) => [SECTION_LABELS[k], rupees(v as number)] as [string, string]);
      const flags = (['selfSenior', 'parentsSenior', 'metro'] as const).filter((k) => d?.declarations?.[k] === true);
      const tables: SuwiTable[] = [];
      if (amounts.length) tables.push({ title: `${p.name} · tax declaration ${fy}`, columns: ['Section', 'Declared (year)'], rows: amounts, report: { label: `${p.name}'s Salary details`, userId: p.userId, tab: 'salary' } });
      if (proofs.length) tables.push({ title: `${p.name} · investment proofs ${fy}`, columns: ['Item', 'Declared', 'Proof amount', 'Status'], rows: proofs.map((x) => [x.label, rupees(x.declaredPaise), rupees(x.amountPaise), x.status]), report: { label: 'Investment proofs', view: 'investmentproofs' } });
      return {
        data: {
          person: p.name, employeeId: p.employeeId ?? null, fy,
          declaration: d ? {
            regime: d.regime ?? null, enteredBy: d.status ? 'employee (app)' : 'HR', state: d.status ?? 'entered by HR', submittedOn: d.submittedAt ? new Date(d.submittedAt).toISOString().slice(0, 10) : null,
            proofs: d.proofs ?? 'none', declared: Object.fromEntries(amounts), ...(flags.length ? { flags } : {}),
          } : null,
          ...(d ? {} : { noDeclaration: `${p.name} has no tax declaration for FY ${fy}: TDS uses the company's default regime with no deductions.` }),
          proofs: proofs.map((x) => ({ item: x.label, section: x.section, declared: rupees(x.declaredPaise), proofAmount: rupees(x.amountPaise), status: x.status })),
        },
        tables,
        links: [link, ...(proofs.length ? [{ label: 'Open investment proofs', view: 'investmentproofs' }] : [])],
      };
    },
  },
  {
    name: 'person_fbp',
    area: 'payroll',
    payroll: true,
    timeoutMs: 8000,
    label: (i) => `${str(i.person) || 'Their'} FBP${i.fy ? ` ${i.fy}` : ''}`,
    description: "One person's flexible benefit plan (FBP) for a financial year: their FBP split in force (amount per head, pool, unassigned) and the FBP bills they uploaded with status. Give a name, employee ID or userId. For \"show X's FBP\", \"has X declared their FBP split\", \"X's FBP bills\". For everyone use fbp_splits or fbp_bills.",
    input_schema: { type: 'object', properties: PERSON_PROP, required: ['person'] },
    api: { method: 'GET', path: '/admin/payroll/employees/x/flexible-split' },
    async run(ctx, i) {
      const p = await findPerson(ctx, i.person);
      const fy = fyFrom(i.fy, ctx.today);
      const [split, bills] = await Promise.all([splitForHr(ctx.userId, p.userId, fy), fbpRequestsForAdmin(ctx.userId, fy)]);
      const mine = (bills.requests ?? []).filter((b) => b.userId === p.userId);
      const cur = split.current;
      const heads = cur ? cur.components : split.baseline;
      const tables: SuwiTable[] = [];
      if (heads.length) tables.push({ title: `${p.name} · FBP ${cur ? 'split in force' : 'amounts (no split declared)'} ${fy}`, columns: ['Head', 'Amount (month)', 'Limit'], rows: heads.map((h) => [h.name, rupees(h.amountPaise), h.limitPaise === null ? '—' : rupees(h.limitPaise)]), report: { label: `${p.name}'s Salary details`, userId: p.userId, tab: 'salary' } });
      if (mine.length) tables.push({ title: `${p.name} · FBP bills ${fy}`, columns: ['Head', 'Month', 'Amount', 'Status'], rows: mine.map((b) => [b.headName, b.period, rupees(b.amountPaise), b.status]), report: { label: 'FBP requests', view: 'fbprequests' } });
      return {
        data: {
          person: p.name, employeeId: p.employeeId ?? null, fy,
          hasFbp: split.available, template: split.template?.name ?? null,
          ...(split.available ? {} : { note: `${p.name}'s salary template has no flexible benefit heads.` }),
          splitDeclared: Boolean(cur), splitFrom: cur?.effectiveFrom ?? null, submittedOn: cur?.submittedAt?.slice(0, 10) ?? null,
          pool: split.poolPaise === null ? null : rupees(split.poolPaise), unassigned: cur?.unassignedPaise == null ? null : rupees(cur.unassignedPaise),
          heads: heads.map((h) => ({ head: h.name, amount: rupees(h.amountPaise) })),
          bills: { count: mine.length, pending: mine.filter((b) => b.status === 'pending').length, approved: mine.filter((b) => b.status === 'approved').length, rejected: mine.filter((b) => b.status === 'rejected').length },
          billsDueOn: split.billsDueOn ?? null,
        },
        tables,
        links: [{ label: `Open ${p.name}'s Salary details`, userId: p.userId, tab: 'salary' }, ...(mine.length ? [{ label: 'Open FBP requests', view: 'fbprequests' }] : [])],
      };
    },
  },
);
