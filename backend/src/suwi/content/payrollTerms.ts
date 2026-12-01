/**
 * Suwi's explanation cards: plain-English explanations of the HR, payroll, tax,
 * lifecycle, leave, attendance and engagement terms people ask about, for the
 * explain and payroll_term tools.
 *
 * The rule for every card: it explains the idea, never a figure. No rate, limit,
 * slab, ceiling, due date or amount is written here from memory, because each
 * company's figures live in its own settings (payroll config single source) and
 * the law's figures change: `inSowaka` names the page that holds the live number,
 * and payroll_term reads this company's actual setting for the cards marked
 * `setting`. An `example` uses made-up round numbers to show how the arithmetic
 * works and is labelled as such; it never stands for a real rate.
 */
export type CardTopic = 'pay' | 'statutory' | 'tax' | 'lifecycle' | 'leave' | 'attendance' | 'engagement';

export interface ExplainCard {
  key: string;
  title: string;
  topic: CardTopic;
  /** Other ways people ask for it (lower case). */
  aliases: string[];
  /** The idea in a few plain sentences, with Indian HR context. */
  explain: string;
  /** Where it lives in Sowaka: "Sowaka uses your company's settings in …" or the page that shows it. */
  inSowaka: string;
  /** The page the button opens (a dashboard view key, theme.ts TITLES). */
  view: string;
  /** The Suwi tool that gives this company's live figures for it, when one does. */
  liveFrom?: string;
  /** Made-up round numbers showing the arithmetic; never a real rate or limit. */
  example?: string;
  /** payroll_term reads this company's own setting for it (tools/payroll-terms.ts companySetting). */
  setting?: true;
}

const SETTINGS = 'Sowaka uses your company\'s settings in';
const STAT = `${SETTINGS} Setup › Tax › Statutory & tax`;

export const CARDS: ExplainCard[] = [
  // —— Pay: how salary is built ——
  {
    key: 'ctc', title: 'CTC, gross and net pay', topic: 'pay', setting: true, view: 'templates', liveFrom: 'payroll_term',
    aliases: ['cost to company', 'gross', 'gross pay', 'gross salary', 'net', 'net pay', 'take home', 'take-home', 'in hand', 'in-hand', 'salary breakup', 'ctc vs gross', 'gross vs net'],
    explain: 'CTC (cost to company) is everything the company spends on a person in a year: the earnings, plus the employer\'s contributions (PF, ESI) and benefits such as gratuity when the company counts them inside CTC. Gross pay is a month\'s earnings before anything is taken off. Net pay (take-home) is gross minus the employee\'s deductions (their PF, ESI, professional tax, income tax, any recovery), plus reimbursements, which are paid on top.',
    inSowaka: `${SETTINGS} Setup › Payroll › Salary templates (how CTC is split) and Setup › Tax › Statutory & tax (whether employer PF and ESI sit inside CTC).`,
    example: 'Made-up numbers: a monthly CTC of ₹50,000 with ₹2,000 of employer contributions inside it leaves gross ₹48,000; ₹2,500 of employee deductions makes net ₹45,500, and a ₹1,000 reimbursement on top makes ₹46,500 paid.',
  },
  {
    key: 'basic', title: 'Basic salary', topic: 'pay', setting: true, view: 'payheads', liveFrom: 'payroll_term',
    aliases: ['basic pay', 'basic component', 'basic salary', 'basic and da', 'dearness allowance', 'da'],
    explain: 'The core earning many other figures hang on: HRA is usually a share of Basic, PF is worked out on the PF wage (which Basic is part of), and statutory bonus, gratuity and leave encashment use Basic too. Basic is fully taxable. A higher Basic means more PF and gratuity; a lower one leaves more in allowances.',
    inSowaka: `${SETTINGS} Setup › Payroll › Salary components (the Basic component) and Salary templates (what share of CTC it is).`,
  },
  {
    key: 'hra', title: 'House rent allowance (HRA) and its exemption', topic: 'pay', setting: true, view: 'payheads', liveFrom: 'payroll_term',
    aliases: ['house rent', 'rent allowance', 'hra exemption', 'hra tax', 'rent receipts', 'landlord pan', 'metro city hra'],
    explain: 'An allowance towards rent, usually a share of Basic. Under the old tax regime part of it can be tax-free when the person actually pays rent: the exempt part is the least of three figures the Income-tax Act sets out (HRA received, rent paid above a share of Basic, and a share of Basic that is higher in metro cities). The new regime gives no HRA exemption. Rent is declared on the tax declaration and backed by rent receipts (and the landlord\'s PAN above a limit) as investment proofs.',
    inSowaka: `${SETTINGS} Setup › Payroll › Salary components for the HRA component; the exemption is worked out from the rent on the person's tax declaration, under the regime and rules in Setup › Tax › Statutory & tax › Income Tax (TDS).`,
  },
  {
    key: 'special_allowance', title: 'Special allowance and the balancing component', topic: 'pay', view: 'templates',
    aliases: ['special allowance', 'balancing component', 'balancing allowance', 'other allowance', 'flexi allowance', 'residual'],
    explain: 'Whatever is left of CTC once every other component is worked out is paid as one balancing component, often called special allowance. It is fully taxable. Because it is the remainder, it moves when something else changes: a different PF figure or a new component makes it bigger or smaller with the CTC unchanged.',
    inSowaka: `${SETTINGS} Setup › Payroll › Salary templates: each template names its balancing component.`,
  },
  {
    key: 'fbp', title: 'Flexible benefit plan (FBP)', topic: 'pay', setting: true, view: 'fbpsplits', liveFrom: 'payroll_term',
    aliases: ['flexible benefits', 'flexi benefits', 'flexible benefit', 'fbp components', 'fbp pool', 'fbp split', 'fbp declaration'],
    explain: 'A pool inside CTC that the employee splits between heads such as fuel, internet or books, within each head\'s limit. The heads are paid with salary every month and are taxable until bills come in: an approved bill makes that much of the head tax-free. Whatever the employee leaves unassigned is paid as the balancing component and taxed in full.',
    inSowaka: `${SETTINGS} Setup › Payroll › Salary components (heads marked FBP, and the FBP bill types tab). Employees split the pool and upload bills in the app; HR sees them on Tax uploads › FBP splits and FBP requests.`,
  },
  {
    key: 'fbp_bills', title: 'FBP bills', topic: 'tax', view: 'fbprequests',
    aliases: ['fbp bill', 'fbp request', 'upload fbp bill', 'fuel bill', 'internet bill', 'telephone bill', 'bills for fbp'],
    explain: 'The proof that money paid under an FBP head was spent on what the head is for. A bill is never paid out again (the head was already paid with salary); approving it only makes that much of what was paid tax-free. A month with no approved bill stays taxable, and a rejected bill comes back to the employee with the reason.',
    inSowaka: 'Employees upload bills in the app (Actions › Payroll › FBP); HR approves them on Tax uploads › FBP requests.',
  },
  {
    key: 'reimbursement', title: 'Reimbursements and claims', topic: 'pay', setting: true, view: 'reimbursements', liveFrom: 'payroll_term',
    aliases: ['reimbursements', 'claims', 'claim', 'expense claim', 'fuel reimbursement', 'internet reimbursement', 'bills', 'salary reimbursement', 'business expense'],
    explain: 'Two kinds. A salary reimbursement (fuel, internet, telephone and the like) is a fixed component paid every month and treated as taxable until bills come in: an approved claim of the matching type makes that much tax-free rather than being paid again. A business-expense claim (travel, meals at work) is submitted with a receipt, approved on the dashboard and paid with the next payroll run on top of net pay. Each claim type has its own cap and how far back a claim may be dated.',
    inSowaka: `${SETTINGS} Setup › Reimbursements › Reimbursement types (caps and backdating) and Setup › Payroll › Salary components (salary reimbursements). Claims are decided on Claims › Reimbursement requests.`,
  },
  {
    key: 'meal_card', title: 'Meal card and food coupons', topic: 'pay', setting: true, view: 'payheads', liveFrom: 'payroll_term',
    aliases: ['meal card', 'food coupon', 'food coupons', 'sodexo', 'pluxee', 'meal allowance', 'food card'],
    explain: 'Money loaded onto a food card instead of paid in cash. It shows as an earning and the same amount comes back off as a food-coupon deduction, so net pay is unchanged. It is tax-free up to a limit the tax rules set; anything above is taxed.',
    inSowaka: `${SETTINGS} Setup › Payroll › Salary components for the meal card component; the tax-free limit in use is in payroll_term's answer for your company.`,
  },
  {
    key: 'lop', title: 'Loss of pay (LOP)', topic: 'pay', setting: true, view: 'paiddays', liveFrom: 'payroll_term',
    aliases: ['loss of pay', 'lop days', 'unpaid days', 'payable days', 'absent deduction', 'salary cut for absence', 'why was salary deducted'],
    explain: 'Days in the month a person is not paid for. Salary is spread over the period\'s days (weekly offs and holidays are paid), so paid days are the days less the LOP days, and each earning is paid in that proportion. LOP comes from the attendance calendar (absences, half days at half a day, leave without pay), plus whatever the person\'s paid-days template docks for lates or early exits, less any paid-leave allowance the template gives. HR can type a different figure on the run; it is kept until the run is submitted.',
    inSowaka: `${SETTINGS} Setup › Payroll › Paid days templates (what docks pay) and Setup › Payroll › Pay schedule (the pay period). Each person's LOP days are on Payroll › Payroll Runs › their line.`,
    example: 'Made-up numbers: ₹60,000 gross over a 30-day period with 3 LOP days is 27 paid days, so ₹60,000 × 27 ÷ 30 = ₹54,000; one half day costs half a day, ₹1,000.',
  },
  {
    key: 'paid_days', title: 'Paid days and base days', topic: 'pay', view: 'payruns',
    aliases: ['paid days', 'base days', 'working days', 'days in month', 'salary days', 'payable days calculation', 'calendar days'],
    explain: 'Base days are the days a month\'s salary is spread over; paid days are base days less loss of pay. Someone who joins or leaves inside the period is paid only for the days they were employed, which is not loss of pay. Because the base is the period\'s own number of days, a day is worth a little more in a short month and a little less in a long one.',
    inSowaka: `${SETTINGS} Setup › Payroll › Pay schedule (the period) and Paid days templates; each run shows every person's paid days on Payroll › Payroll Runs.`,
  },
  {
    key: 'attendance_deductions', title: 'Attendance deduction rules (lates and early exits)', topic: 'attendance', view: 'paiddays',
    aliases: ['late deduction', 'deduct for lates', 'late penalty', 'early exit deduction', 'three lates half day', 'paid days template', 'paid days rules'],
    explain: 'Besides absences, a company can dock pay for a pattern of lates or early exits, for example a set number of late marks costing part of a day. These rules sit on paid-days templates, so different groups can have different rules, and one template is the company Default. A template can also make every day paid.',
    inSowaka: `${SETTINGS} Setup › Payroll › Paid days templates.`,
  },
  {
    key: 'arrears', title: 'Arrears', topic: 'pay', setting: true, view: 'payruns', liveFrom: 'payroll_term',
    aliases: ['arrear', 'back pay', 'backdated', 'back-dated', 'retrospective', 'arrears payment', 'revision arrears'],
    explain: 'Pay owed for earlier months that is paid now, usually after a back-dated salary revision. Sowaka works out, for each earlier period already paid, what the new salary would have paid less what was paid, and pays the difference on the next run as an Arrears earning (taxed as that month\'s income). If no component is flagged as the Arrears earning, the amount is shown as owed but not paid. A revision that lowers pay is shown but never recovered automatically.',
    inSowaka: `${SETTINGS} Setup › Payroll › Salary components (the earning flagged Arrears); each run shows the arrears on the person's line in Payroll › Payroll Runs.`,
  },
  {
    key: 'one_time', title: 'One-time amounts (bonus, advance, hold)', topic: 'pay', view: 'payruns',
    aliases: ['one-time', 'one time', 'bonus payout', 'one time bonus', 'joining bonus', 'incentive', 'adjustment', 'adjustments', 'one-off'],
    explain: 'An amount for one person in one month only: a bonus or incentive paid, or a recovery such as a salary advance, taken off. HR enters it against a one-time component on that month\'s draft run; it appears as its own line on that payslip and is taxed as that month\'s income.',
    inSowaka: 'Entered on Payroll › Payroll Runs › the draft run › the person\'s line, against the one-time components in Setup › Payroll › Salary components.',
  },
  {
    key: 'salary_revision', title: 'Salary revision and effective date', topic: 'pay', view: 'employees',
    aliases: ['revision', 'salary revision', 'increment', 'hike', 'raise', 'appraisal hike', 'effective date', 'ctc change', 'promotion pay'],
    explain: 'A change of CTC from a given date. Sowaka pays each day of a period on the salary in force that day: a revision taking effect mid-period splits that month into two parts, and one dated in an earlier, already paid period is settled as arrears on the next run. A correction of a wrongly typed CTC is not a revision and never makes arrears.',
    inSowaka: 'Done on the person\'s profile › Salary details (payroll access), where the revision history is kept.',
  },
  {
    key: 'salary_template', title: 'Salary templates and components', topic: 'pay', view: 'templates',
    aliases: ['salary structure', 'pay structure', 'pay group', 'salary template', 'salary component', 'pay head', 'components'],
    explain: 'A salary template is a reusable pay structure: which components a person gets and how each is worked out (a share of CTC or Basic, a flat amount, or set per person), with one balancing component taking the rest. Components come from one catalogue, each marked taxable or not and whether it counts for PF or ESI. A person can have their own changes on top of the template.',
    inSowaka: `${SETTINGS} Setup › Payroll › Salary components and Salary templates; one person's is on their profile › Salary details.`,
  },
  {
    key: 'overtime', title: 'Overtime pay', topic: 'pay', setting: true, view: 'templates', liveFrom: 'payroll_term',
    aliases: ['ot', 'ot pay', 'overtime hours', 'overtime rate', 'double rate'],
    explain: 'Pay for approved overtime hours on top of salary. A salary template can set the rule (an hourly rate worked out from monthly Basic or gross with a multiplier, or a flat amount an hour) and the run multiplies it by the month\'s approved hours; without a rule, HR types the amount on the run. Overtime is taxable. The employee can ask for comp off instead of pay.',
    inSowaka: `${SETTINGS} Setup › Payroll › Salary templates (each template's overtime rule).`,
    example: 'Made-up numbers: a rule of ₹100 an hour and 10 approved hours pays ₹1,000 that month.',
  },
  {
    key: 'payroll_run', title: 'Payroll run and its stages', topic: 'pay', view: 'payruns', liveFrom: 'payroll_run_check',
    aliases: ['payroll run', 'run payroll', 'draft run', 'submit payroll', 'approve payroll', 'run status', 'recalculate'],
    explain: 'A month\'s payroll is one run. It starts as a draft, worked out from each person\'s salary and attendance; HR checks paid days and adds one-time amounts, recalculating as needed. Once submitted, payslips go to the app and the figures are fixed; a submitted run is reopened only to correct it. Suwi can list the blockers and flags before submitting.',
    inSowaka: 'Payroll › Payroll Runs.',
  },
  {
    key: 'payslip', title: 'Reading a payslip', topic: 'pay', view: 'payruns', liveFrom: 'payslip_explain',
    aliases: ['payslip', 'salary slip', 'pay slip', 'explain payslip', 'payslip lines'],
    explain: 'A payslip lists the month\'s paid days and loss of pay, each earning (with the full-month figure where loss of pay cut it), each deduction, reimbursements paid on top, and net pay. Employer contributions are shown apart because they are cost to the company, not pay. Where the TDS engine is on, a tax work sheet shows how the month\'s income tax was reached.',
    inSowaka: 'Each person\'s payslips are on their profile › Salary details and on Payroll › Payroll Runs; employees download them in the app under Actions › Payroll › Downloads.',
  },
  {
    key: 'pay_schedule', title: 'Pay period, pay day and payroll deadlines', topic: 'pay', setting: true, view: 'payschedule', liveFrom: 'payroll_term',
    aliases: ['pay period', 'payroll cycle', 'cut off', 'cutoff', 'pay day', 'salary date', 'payroll period', '26 to 25', 'deadline', 'deadlines', 'payroll deadline', 'due date', 'due dates', 'when to submit payroll', 'statutory due dates', 'when is pf due', 'when is tds due'],
    explain: 'The pay period is the stretch of days one month\'s salary covers; it can be the calendar month or a cycle that ends mid-month so attendance closes before pay day. Attendance and loss of pay are counted over the period, and the pay day is when salaries are paid.',
    inSowaka: `${SETTINGS} Setup › Payroll › Pay schedule.`,
  },
  {
    key: 'salary_advance', title: 'Salary advance and recovery', topic: 'pay', view: 'payruns',
    aliases: ['advance', 'salary advance', 'loan recovery', 'recovery', 'advance deduction', 'emi from salary'],
    explain: 'Money given to an employee ahead of salary and taken back from later pay. In Sowaka the recovery is a one-time deduction HR enters on each month\'s draft run, so the amount and the months are HR\'s choice.',
    inSowaka: 'Entered on Payroll › Payroll Runs › the draft run, against a deduction component in Setup › Payroll › Salary components.',
  },
  {
    key: 'held_pay', title: 'Held salary during notice', topic: 'pay', view: 'exits',
    aliases: ['hold salary', 'salary on hold', 'held pay', 'pay held', 'withheld salary'],
    explain: 'While someone serves notice, their monthly pay can be worked out as usual but held back from the bank payment, then paid with the final settlement. A held payslip stays on the run and the registers.',
    inSowaka: 'Follows the exit\'s rules (Setup › Payroll › Exit settings); held months show on the person\'s final settlement on People › Exits.',
  },
  {
    key: 'employer_contributions', title: 'Employer contributions', topic: 'pay', view: 'payrollreports',
    aliases: ['employer pf', 'employer esi', 'employer share', 'employer cost', 'cost to company lines', 'edli', 'admin charges'],
    explain: 'What the company pays on top of an employee\'s own deductions: its share of PF (part of it to the pension scheme), ESI, labour welfare fund, insurance and admin charges, and benefits such as the gratuity provision. They are cost to the company, not take-home; whether they sit inside CTC or on top is the company\'s choice.',
    inSowaka: `${STAT} (EPF and ESI tabs: employer share inside CTC or not); the Payroll Liability Summary on Payroll › Payroll Reports totals them.`,
  },

  // —— Statutory ——
  {
    key: 'pf', title: 'Provident fund (PF / EPF)', topic: 'statutory', setting: true, view: 'statutorycomponents', liveFrom: 'payroll_term',
    aliases: ['epf', 'provident fund', 'pf ceiling', 'wage ceiling', 'pf wage', 'restricted pf', 'actual pf', 'pf contribution', 'pf deduction', 'epfo'],
    explain: 'A retirement fund that the employee and the employer both pay into every month, as a share of the PF wage (Basic and the other components marked for PF). The law sets a wage ceiling: a company can restrict contributions to the ceiling or pay on the actual wage. Part of the employer\'s share goes to the pension scheme (EPS), which is always capped at the ceiling. The rates and the ceiling are set by law and change from time to time.',
    inSowaka: `${STAT} › EPF (on or off, restricted or actual, employer share inside CTC); the rates and ceiling in force come from the same settings, and payroll_term shows them for your company.`,
  },
  {
    key: 'eps', title: 'Pension scheme (EPS) and EDLI', topic: 'statutory', view: 'statutorycomponents',
    aliases: ['eps', 'pension', 'employee pension scheme', 'edli', 'deposit linked insurance', 'pension contribution'],
    explain: 'Of the employer\'s PF share, a part goes to the Employees\' Pension Scheme for a monthly pension after retirement, worked out on the PF wage up to the ceiling; the rest stays in the employee\'s PF account. EDLI is life cover the employer pays a small contribution for. A person can be set not to contribute to EPS where the rules allow.',
    inSowaka: `${STAT} › EPF; a person's own choices are on their profile › Salary details › statutory.`,
  },
  {
    key: 'uan', title: 'UAN and PF account', topic: 'statutory', view: 'employees',
    aliases: ['uan', 'universal account number', 'pf account number', 'pf number', 'link uan', 'pf transfer'],
    explain: 'The UAN is a person\'s one PF number for life, carried from employer to employer; each employer adds a member account under it. It is needed for PF filings, and employees use it to see their balance and move money from an old employer.',
    inSowaka: 'Kept on the person\'s profile › Salary details; employees add it in the app under Actions › Payroll (Link PF account).',
  },
  {
    key: 'esi', title: 'Employee State Insurance (ESI)', topic: 'statutory', setting: true, view: 'statutorycomponents', liveFrom: 'payroll_term',
    aliases: ['esic', 'state insurance', 'esi ceiling', 'esi contribution', 'esi period', 'esi eligibility'],
    explain: 'Medical and cash-benefit insurance for people whose monthly wage is at or below the ESI wage ceiling, paid for by a small employee share and a larger employer share. Eligibility is decided at the start of each contribution period: someone covered stays covered until that period ends, even if a raise takes them over the ceiling.',
    inSowaka: `${STAT} › ESI (on or off, employer share inside CTC); the rates and ceiling in force are in payroll_term's answer for your company.`,
  },
  {
    key: 'pt', title: 'Professional tax (PT)', topic: 'statutory', setting: true, view: 'statutorycomponents', liveFrom: 'payroll_term',
    aliases: ['professional tax', 'profession tax', 'pt slab', 'pt slabs', 'pt deduction'],
    explain: 'A small tax some states levy on salaried people, taken from salary by the employer and paid to the state. The amount depends on the state the person works in and their monthly gross, by slabs; some states charge a different amount in one month of the year, and some levy none. Under the old regime it is deductible from taxable income.',
    inSowaka: `${STAT} › Professional Tax, by the work location's state. One person can be taken off PT (e.g. a consultant): their profile › Salary details › Statutory › Professional Tax switch; the next payroll run or recompute follows it.`,
  },
  {
    key: 'lwf', title: 'Labour Welfare Fund (LWF)', topic: 'statutory', setting: true, view: 'statutorycomponents', liveFrom: 'payroll_term',
    aliases: ['labour welfare', 'welfare fund', 'lwf deduction'],
    explain: 'A small contribution by employee and employer to a state welfare fund. Each state sets the amount and how often it is taken (some monthly, some twice a year); states without one charge nothing.',
    inSowaka: `${STAT} › Labour Welfare Fund, by state; a company can switch it off for a state, and one person can be taken off it on their profile › Salary details › Statutory › Labour Welfare Fund switch.`,
  },
  {
    key: 'bonus', title: 'Statutory bonus', topic: 'statutory', setting: true, view: 'statutorycomponents', liveFrom: 'payroll_term',
    aliases: ['statutory bonus', 'bonus act', 'payment of bonus', 'annual bonus'],
    explain: 'Under the Payment of Bonus Act, employees earning up to a wage limit get a yearly bonus between a minimum and maximum share of their bonus wage (Basic, or the state minimum wage if higher, up to a cap). A company can pay it monthly as a salary line or once a year.',
    inSowaka: `${STAT} › Statutory Bonus (on or off, rate, how often).`,
  },
  {
    key: 'gratuity', title: 'Gratuity', topic: 'statutory', setting: true, view: 'payheads', liveFrom: 'payroll_term',
    aliases: ['gratuity provision', 'gratuity eligibility', 'gratuity formula', 'gratuity act'],
    explain: 'A lump sum paid when someone leaves after the qualifying years of continuous service, worked out from their last Basic and completed years by the formula in the Payment of Gratuity Act, and tax-free up to the legal limit. Companies provide for it every month, which is why it can appear as an employer benefit inside CTC, though nothing reaches the employee until they leave.',
    inSowaka: `${SETTINGS} Setup › Payroll › Salary components (the gratuity benefit); a leaver's gratuity is worked out on their final settlement on People › Exits.`,
  },
  {
    key: 'minimum_wage', title: 'Minimum wage', topic: 'statutory', view: 'statutorycomponents',
    aliases: ['minimum wages', 'state minimum wage', 'wage floor'],
    explain: 'The least a state allows an employer to pay for a kind of work, set per state and skill level and revised from time to time. Statutory bonus uses it where it is higher than Basic.',
    inSowaka: `${STAT} › Statutory Bonus (the minimum wages entered per state).`,
  },
  {
    key: 'statutory_filing', title: 'PF, ESI, PT and TDS filings', topic: 'statutory', view: 'payrollreports',
    aliases: ['ecr', 'challan', 'pf return', 'esi return', 'tds return', '24q', 'form 24q', 'file returns', 'statutory filing', 'compliance'],
    explain: 'Each month the employer pays what it deducted (PF, ESI, PT, TDS) to the government and files returns: an ECR for PF, the ESI contribution, PT to the state and quarterly TDS returns. Sowaka produces the reports these need; the payment and filing are done on the government portals.',
    inSowaka: 'Payroll › Payroll Reports (PF, ESI, PT reports and the Payroll Liability Summary). Payroll › Payroll Dashboard shows what is owed for the last finished month.',
  },

  // —— All of them at once (1 Dec 2026: "what forms of taxes are there in our payroll?" found no card) ——
  {
    key: 'taxes_overview', title: 'Taxes and statutory deductions in payroll', topic: 'tax', setting: true, view: 'statutorycomponents', liveFrom: 'payroll_term',
    aliases: ['taxes', 'forms of tax', 'forms of taxes', 'types of tax', 'types of taxes', 'kinds of tax', 'what taxes', 'which taxes', 'taxes in payroll', 'taxes on salary', 'statutory deductions', 'statutory components', 'government deductions', 'what is deducted from salary', 'deductions in payroll', 'tax and deductions'],
    explain: 'Two are taxes: income tax (TDS), which the employer withholds every month (cess and, on high incomes, surcharge are part of it), and Professional Tax, a small state tax on salaried people in the states that levy it. The rest are statutory contributions rather than taxes: Provident Fund (12% from the employee, 12% from the employer), ESI (for wages up to the ESI ceiling), Labour Welfare Fund (a small state levy, monthly or twice a year by state) and statutory bonus (paid to eligible employees, not deducted). Which of these apply depends on the company\'s setup and each person\'s state and wage.',
    inSowaka: `${STAT}: Income Tax (TDS), Provident Fund, ESI, Professional Tax, Labour Welfare Fund and Statutory Bonus, each on its own tab; payroll_term's answer for your company says which are on.`,
  },
  // —— Income tax ——
  {
    key: 'tds', title: 'Income tax on salary (TDS)', topic: 'tax', setting: true, view: 'statutorycomponents', liveFrom: 'payroll_term',
    aliases: ['income tax', 'tax deducted at source', 'section 192', 'tax on salary', 'monthly tax', 'why is tax deducted', 'tds engine', 'tax calculation'],
    explain: 'The employer withholds income tax from salary every month so that the year\'s tax is paid by March. Each month the year\'s taxable salary is projected (paid so far plus the months to come), the year\'s tax worked out under the person\'s regime and declarations, what was already withheld taken off, and the rest spread over the months left. So tax moves when pay, declarations, approved bills or proofs change.',
    inSowaka: `${STAT} › Income Tax (TDS): the engine switch, the default regime and each regime's slabs for the year. With the engine off, tax is what HR types on each run.`,
  },
  {
    key: 'tax_regime', title: 'Old and new tax regimes', topic: 'tax', view: 'statutorycomponents', liveFrom: 'payroll_term',
    aliases: ['new regime', 'old regime', 'regimes', 'tax regime', 'which regime', 'choose regime', 'regime change', '115bac'],
    explain: 'Two ways to work out income tax. The new regime (the default under the law) has lower slab rates but allows almost no deductions or exemptions. The old regime has higher rates but allows HRA exemption, 80C, 80D, home-loan interest, professional tax and the like. Each employee picks one for the year; without a choice, the company\'s default regime applies.',
    inSowaka: `${STAT} › Income Tax (TDS) (default regime and each regime's slabs); employees choose theirs in the app under Actions › Payroll › Tax › Tax regime.`,
  },
  {
    key: 'standard_deduction', title: 'Standard deduction', topic: 'tax', view: 'statutorycomponents',
    aliases: ['standard deduction', 'flat deduction salary'],
    explain: 'A flat amount every salaried person takes off their salary income before tax, with no proof needed. The amount differs between the regimes and is set in each year\'s budget.',
    inSowaka: `${STAT} › Income Tax (TDS), per regime for the year.`,
  },
  {
    key: 'rebate', title: 'Tax rebate (section 87A) and marginal relief', topic: 'tax', view: 'statutorycomponents',
    aliases: ['rebate', '87a', 'section 87a', 'marginal relief', 'zero tax', 'no tax up to'],
    explain: 'A rebate that cancels the tax of someone whose taxable income is up to a limit, so they pay nothing. Marginal relief stops a person just above the limit paying more tax than the income above the limit. Both limits are set per regime in each year\'s budget.',
    inSowaka: `${STAT} › Income Tax (TDS), per regime for the year.`,
  },
  {
    key: 'cess', title: 'Cess and surcharge', topic: 'tax', view: 'statutorycomponents',
    aliases: ['cess', 'health and education cess', 'surcharge'],
    explain: 'Cess is a percentage added on top of the income tax itself; surcharge is an extra percentage on the tax of people with high incomes. Both are set in the budget.',
    inSowaka: `${STAT} › Income Tax (TDS).`,
  },
  {
    key: 'sec80c', title: 'Section 80C deductions', topic: 'tax', view: 'investmentproofs',
    aliases: ['80c', 'section 80c', 'ppf', 'elss', 'life insurance premium', 'tuition fees', 'tax saving investments', 'nsc'],
    explain: 'Under the old regime, money put into PPF, ELSS funds, life insurance, the employee\'s own PF, children\'s tuition fees, home-loan principal and the like can be taken off taxable income, up to a yearly limit. It does nothing under the new regime.',
    inSowaka: `${SETTINGS} Setup › Tax › Statutory & tax › Income Tax (TDS) for the limit; employees declare in the app and upload proofs, which HR checks on Tax uploads › Investment proofs.`,
  },
  {
    key: 'sec80d', title: 'Section 80D (health insurance)', topic: 'tax', view: 'investmentproofs',
    aliases: ['80d', 'section 80d', 'health insurance premium', 'mediclaim', 'parents insurance'],
    explain: 'Under the old regime, health insurance premiums for oneself and family, and separately for parents, can be taken off taxable income up to limits that are higher for senior citizens.',
    inSowaka: `${SETTINGS} Setup › Tax › Statutory & tax › Income Tax (TDS) for the limits; declared and proved like other investments.`,
  },
  {
    key: 'home_loan', title: 'Home-loan interest (section 24(b))', topic: 'tax', view: 'investmentproofs',
    aliases: ['24b', 'section 24', 'home loan interest', 'housing loan', 'home loan certificate'],
    explain: 'Under the old regime, interest paid on a loan for a house one lives in can be taken off income up to a yearly limit (the principal counts under 80C instead). A certificate from the lender is the proof.',
    inSowaka: `${SETTINGS} Setup › Tax › Statutory & tax › Income Tax (TDS) for the limit; declared and proved like other investments.`,
  },
  {
    key: 'nps', title: 'NPS (section 80CCD)', topic: 'tax', view: 'investmentproofs',
    aliases: ['nps', '80ccd', '80ccd(1b)', 'national pension system', 'employer nps'],
    explain: 'Contributions to the National Pension System get a deduction of their own on top of 80C under the old regime, up to a limit; an employer\'s contribution to an employee\'s NPS is treated separately and is allowed in both regimes within a limit.',
    inSowaka: `${SETTINGS} Setup › Tax › Statutory & tax › Income Tax (TDS) for the limits.`,
  },
  {
    key: 'tax_declaration', title: 'Investment declaration', topic: 'tax', view: 'investmentproofs', liveFrom: 'tax_proofs_status',
    aliases: ['investment declaration', 'tax declaration', 'declaration', 'form 12bb', '12bb', 'declare investments', 'reopen declaration'],
    explain: 'At the start of the year each employee says which regime they want and, under the old regime, what they expect to invest or pay (80C, 80D, rent, home loan). The employer uses it to withhold the right tax each month. Without a declaration, tax is worked out on the default regime with no deductions.',
    inSowaka: 'Employees declare in the app under Actions › Payroll › Tax › Investment declaration (HR can also enter it on their profile › Salary details). Suwi can list who has not declared.',
  },
  {
    key: 'investment_proofs', title: 'Investment proofs', topic: 'tax', view: 'investmentproofs', liveFrom: 'tax_proofs_status',
    aliases: ['proofs', 'tax proofs', 'submit proofs', 'proof submission', 'rent receipts', 'proof verification'],
    explain: 'Towards the end of the year, the evidence behind the declaration: receipts, statements and certificates. HR checks each; what is not proved is taken back out of the deductions, so tax in the last months can rise.',
    inSowaka: 'Employees upload in the app under Actions › Payroll › Tax › Investment proofs; HR approves or sends back on Tax uploads › Investment proofs.',
  },
  {
    key: 'form16', title: 'Form 16', topic: 'tax', setting: true, view: 'payruns', liveFrom: 'form16_status',
    aliases: ['form 16', 'form-16', 'form16', 'tds certificate', 'part a', 'part b', 'traces', 'form 16 upload', 'download form 16'],
    explain: 'The certificate an employer gives each employee after the financial year, showing the salary paid and the tax deducted and deposited. Part A (from the TRACES portal, once the last quarter\'s TDS return is filed) lists the tax deposited quarter by quarter; Part B is the salary break-up and the tax computation. Employees file their own return from it. It is due by a date the tax rules set after the year ends.',
    inSowaka: 'Sowaka does not generate Form 16 (Part A from TRACES, Part B from the payroll software or CA). The dashboard has no upload page at the moment (the card on Payroll Runs was taken off on 24 Nov 2026), so Sowaka support uploads the PDFs, and employees download them in the app under Payroll › Downloads › Form 16. form16_status gives the due date and who is missing one.',
  },
  {
    key: 'pan_tan', title: 'PAN and TAN', topic: 'tax', view: 'taxdetails',
    aliases: ['pan', 'tan', 'pan card', 'tax account number', 'deductor', 'tds circle'],
    explain: 'PAN is a person\'s (or company\'s) income-tax number; an employee without one on record has tax withheld at a higher rate. TAN is the employer\'s number for deducting and depositing TDS, and goes on every TDS return and Form 16.',
    inSowaka: 'The company\'s are on Setup › Tax › Tax details; an employee\'s PAN is on their profile › Salary details, and they add it in the app under Actions › Payroll.',
  },

  // —— Employee lifecycle ——
  {
    key: 'offer', title: 'Offer and offer letter', topic: 'lifecycle', view: 'onboarding',
    aliases: ['offer', 'offer letter', 'send offer', 'offer accepted', 'job offer', 'ctc offer'],
    explain: 'The written job offer: role, CTC, joining date and terms. Once the candidate accepts, they become a joiner and pre-boarding starts.',
    inSowaka: 'Employee lifecycle › Onboarding › New offer letter (where the lifecycle module is on); the wording is in Setup › Employee lifecycle › Document templates.',
  },
  {
    key: 'preboarding', title: 'Pre-boarding and the joining portal', topic: 'lifecycle', view: 'onboarding',
    aliases: ['pre-boarding', 'preboarding', 'joining portal', 'before joining', 'joining documents', 'joining formalities'],
    explain: 'The time between an accepted offer and Day 1. The joiner fills in their details and uploads documents on the joining portal, and HR prepares their first day.',
    inSowaka: 'Employee lifecycle › Onboarding › Pre-boarding; each joiner\'s profile is under People › Employees › Pre-boarding.',
  },
  {
    key: 'onboarding', title: 'Onboarding', topic: 'lifecycle', view: 'onboarding',
    aliases: ['onboarding', 'induction', 'joiner', 'new joiner', 'first week', 'day 1', 'joining day', 'buddy', 'onboarding tasks', 'checklist'],
    explain: 'Bringing a new person in: Day 1, accounts and devices, introductions, the first tasks and policies to read. Each joiner gets the tasks on their onboarding template, some for them and some for HR, their manager or IT.',
    inSowaka: 'Employee lifecycle › Onboarding (First week); the tasks come from Setup › Employee lifecycle › Onboarding templates. Joiners see theirs in the app under Actions › Onboarding.',
  },
  {
    key: 'probation', title: 'Probation', topic: 'lifecycle', view: 'onboarding',
    aliases: ['probation', 'probation period', 'on probation', 'extend probation', 'probation review'],
    explain: 'A first stretch of employment during which the company and the person see whether the role fits, often with a shorter notice period. It ends in a confirmation review: confirm, or extend it.',
    inSowaka: 'Employee lifecycle › Onboarding › Probation; the length follows the company\'s templates and each joiner\'s record.',
  },
  {
    key: 'confirmation', title: 'Confirmation', topic: 'lifecycle', view: 'onboarding',
    aliases: ['confirmation', 'confirmed', 'confirm employee', 'confirmation letter', 'confirmation review'],
    explain: 'The decision at the end of probation that the person is now a permanent employee. The manager reviews and confirms or extends, the head of department approves, and a confirmation letter can follow.',
    inSowaka: 'Managers review in the app under Actions › Confirmation; HR follows it on Employee lifecycle › Onboarding › Probation and makes the letter on Employee lifecycle › Documents.',
  },
  {
    key: 'reporting_manager', title: 'Reporting manager', topic: 'lifecycle', view: 'orgchart',
    aliases: ['reporting manager', 'manager', 'reports to', 'line manager', 'approver', 'change manager'],
    explain: 'The person someone reports to. In Sowaka the reporting manager is who decides their leave, overtime and attendance corrections in the app (unless the shift template sends them to HR), writes their reviews, and sees them on the manager dashboard. Someone with no reporting manager cannot apply for leave.',
    inSowaka: 'Set on the person\'s profile under People › Employees; the tree is on People › Org chart.',
  },
  {
    key: 'notice_period', title: 'Notice period', topic: 'lifecycle', view: 'exitsettings',
    aliases: ['notice', 'notice period', 'serving notice', 'notice pay', 'notice shortfall', 'buyout', 'notice recovery'],
    explain: 'The time between someone resigning (or being let go) and their last working day, as their contract says. In Sowaka notice pay and notice recovery are switched off for every company: salary runs to the last working day, with nothing added or taken back for notice.',
    inSowaka: 'The last day is set when the exit is recorded (People › Exits, or Employee lifecycle › Offboarding); what each kind of exit does is in Setup › Payroll › Exit settings.',
  },
  {
    key: 'resignation', title: 'Resignation', topic: 'lifecycle', view: 'offboarding',
    aliases: ['resign', 'resignation', 'quit', 'accept resignation', 'withdraw resignation'],
    explain: 'An employee\'s notice that they are leaving, with a reason and a proposed last day. HR accepts it, which starts their exit; until then it can be withdrawn. Resigning in the app is hidden in the current build, so employees resign through HR.',
    inSowaka: 'Employee lifecycle › Offboarding › Resignations (where the lifecycle module is on), or record the exit on People › Employees.',
  },
  {
    key: 'exit_kinds', title: 'Kinds of exit', topic: 'lifecycle', view: 'exitsettings',
    aliases: ['exit type', 'terminated', 'termination', 'absconding', 'retirement', 'end of contract', 'exit reason'],
    explain: 'How someone leaves: they resigned, were terminated, retired, their contract ended and the like. The kind decides the starting rules for that exit, such as whether salary runs to the last day and when their app access ends.',
    inSowaka: `${SETTINGS} Setup › Payroll › Exit settings; HR can change them for one person when recording the exit.`,
  },
  {
    key: 'clearance', title: 'Clearance', topic: 'lifecycle', view: 'exits',
    aliases: ['clearance', 'no dues', 'handover', 'asset return', 'exit checklist', 'nodues'],
    explain: 'The checks before someone leaves: handover done, company things returned, nothing owed either way. The final settlement is approved once clearance is ticked off.',
    inSowaka: 'Ticked on the person\'s exit on People › Exits (or Offboarding › Exit and settlement); the offboarding tasks come from Setup › Employee lifecycle › Offboarding templates.',
  },
  {
    key: 'exit_interview', title: 'Exit interview', topic: 'lifecycle', view: 'exits',
    aliases: ['exit interview', 'exit feedback', 'why leaving', 'exit survey'],
    explain: 'A conversation or form with someone leaving about why, and what could be better. Their answers are kept with their exit for HR.',
    inSowaka: 'Leavers answer in the app under Actions › Off-boarding › Exit interview; HR reads it on their exit on People › Exits.',
  },
  {
    key: 'fnf', title: 'Full and final settlement (F&F)', topic: 'lifecycle', setting: true, view: 'exits', liveFrom: 'final_settlement',
    aliases: ['full and final', 'full & final', 'final settlement', 'f&f', 'fnf', 'exit settlement', 'leaver settlement', 'settlement'],
    explain: 'The last statement for someone who has left: any months held since notice began, salary up to the last working day, leave encashment and gratuity where due, less PF and the year\'s remaining income tax. HR checks it, can change a line with a reason, ticks clearance, approves it and marks it paid. A draft is worked out afresh each time it is opened; approving freezes it.',
    inSowaka: 'People › Exits › the person (or Employee lifecycle › Offboarding › Exit and settlement). Encashment follows each leave type\'s rule in Setup › Attendance › Shift templates; what each kind of exit does is in Setup › Payroll › Exit settings.',
  },
  {
    key: 'relieving_letter', title: 'Relieving and experience letters', topic: 'lifecycle', view: 'lifecycle_documents',
    aliases: ['relieving letter', 'experience letter', 'service certificate', 'exit letter', 'letters'],
    explain: 'A relieving letter confirms the person has been released from their duties on their last day; an experience letter records their role and time with the company. Both are usually given once clearance and the settlement are done.',
    inSowaka: 'Made on Employee lifecycle › Documents from the wording in Setup › Employee lifecycle › Document templates.',
  },
  {
    key: 'employee_id', title: 'Employee ID', topic: 'lifecycle', view: 'employees',
    aliases: ['employee id', 'emp id', 'employee code', 'staff id'],
    explain: 'A person\'s number in the company. Sowaka matches imported attendance and sheets on it, so changing it on a record changes which rows belong to them.',
    inSowaka: 'On the person\'s profile under People › Employees.',
  },

  // —— Leave and holidays ——
  {
    key: 'leave_types', title: 'Leave types and entitlement', topic: 'leave', view: 'shifttypes', liveFrom: 'leave_type_settings',
    aliases: ['leave type', 'leave policy', 'entitlement', 'casual leave', 'sick leave', 'earned leave', 'privilege leave', 'cl', 'sl', 'el', 'pl', 'how many leaves'],
    explain: 'The kinds of leave people can take (casual, sick, earned and so on) and how many days of each they get in a year. Entitlements are a company\'s policy within the law of its state; each type has its own rules for crediting, carry forward, encashment and approval.',
    inSowaka: `${SETTINGS} Setup › Attendance › Shift templates › leave types: each template carries its leave types, so different groups can have different leave.`,
  },
  {
    key: 'leave_credit', title: 'Leave credits (accrual)', topic: 'leave', view: 'leavebalances', liveFrom: 'leave_balance',
    aliases: ['leave credit', 'accrual', 'leave accrual', 'monthly credit', 'credited', 'pro rata leave', 'leave for new joiner'],
    explain: 'How leave is added to a balance: all at once at the start of the year, or a little every month as it is earned. A joiner part-way through the year gets a share for the time left.',
    inSowaka: `${SETTINGS} Setup › Attendance › Shift templates › leave types (how each type is credited). Balances are on Time office › Leave balances.`,
  },
  {
    key: 'carry_forward', title: 'Carry forward and lapse', topic: 'leave', view: 'shifttypes',
    aliases: ['carry forward', 'carryforward', 'carry over', 'lapse', 'leave lapse', 'unused leave', 'year end leave'],
    explain: 'What happens to unused leave at the year\'s end: some types carry over to the next year (often up to a cap), others lapse.',
    inSowaka: `${SETTINGS} Setup › Attendance › Shift templates › leave types (each type's carry-forward and reset rule).`,
  },
  {
    key: 'encashment', title: 'Leave encashment', topic: 'leave', view: 'shifttypes',
    aliases: ['encashment', 'leave encashment', 'encash leave', 'leave payout'],
    explain: 'Being paid for unused leave instead of taking it, usually at exit. Each leave type says whether it can be encashed; the amount is worked out from Basic for each day encashed, and encashment at exit is tax-free within a legal limit.',
    inSowaka: `${SETTINGS} Setup › Attendance › Shift templates › leave types; at exit it is a line on the final settlement on People › Exits.`,
  },
  {
    key: 'comp_off', title: 'Comp off', topic: 'leave', view: 'overtime',
    aliases: ['comp off', 'comp-off', 'compensatory off', 'compensatory leave', 'worked on holiday'],
    explain: 'A day off given in return for working extra, such as on a weekly off or holiday. In Sowaka an employee asking for overtime can choose comp off instead of pay; once approved it becomes leave they can take.',
    inSowaka: 'Approved on Time office › Overtime; whether a template allows it is set in Setup › Attendance › Shift templates.',
  },
  {
    key: 'holiday_bank', title: 'Holiday Bank and holidays', topic: 'leave', view: 'holidaybank', liveFrom: 'holiday_bank',
    aliases: ['holiday', 'holidays', 'public holiday', 'festival holiday', 'national holiday', 'restricted holiday', 'holiday list', 'holiday bank'],
    explain: 'The company\'s holidays, each for one work location or all, since festivals differ by state. A holiday is a paid day off: attendance does not mark it absent and leave taken across it does not count it.',
    inSowaka: 'Setup › Attendance › Holiday bank. Employees see holidays on their Attendance calendar in the app.',
  },
  {
    key: 'week_off', title: 'Weekly offs', topic: 'leave', view: 'shifttypes',
    aliases: ['week off', 'weekly off', 'weekend', 'saturday off', 'alternate saturday', 'sunday', 'off day'],
    explain: 'The regular days off each week, such as Sunday, or Saturday and Sunday, or some Saturdays of the month. They are paid and never count as absence or leave.',
    inSowaka: `${SETTINGS} Setup › Attendance › Shift templates (each template's weekly offs).`,
  },
  {
    key: 'half_day', title: 'Half days', topic: 'leave', view: 'shifttypes',
    aliases: ['half day', 'half-day', 'half day leave', 'half day rule', 'first half', 'second half'],
    explain: 'A day worth half: either half a day of leave applied for, or a day the shift\'s rules mark half because too few hours were worked or the punch came too late. A half day not covered by leave costs half a day of pay.',
    inSowaka: `${SETTINGS} Setup › Attendance › Shift templates (the hours and times that make a half day).`,
  },
  {
    key: 'lwp', title: 'Leave without pay (LWP)', topic: 'leave', view: 'shifttypes',
    aliases: ['lwp', 'leave without pay', 'unpaid leave', 'lop leave'],
    explain: 'Leave someone asks for knowing it is unpaid, for example when their balance has run out. It is neither paid leave nor an absence: every approved day is loss of pay (half a day for a half day) and shows on the calendar as Leave without pay.',
    inSowaka: 'A leave type with Leave without pay switched on, in Setup › Attendance › Shift templates › leave types.',
  },
  {
    key: 'leave_approval', title: 'Leave approval and cancellation', topic: 'leave', view: 'leave', liveFrom: 'pending_requests',
    aliases: ['approve leave', 'leave approval', 'who approves leave', 'cancel leave', 'leave cancellation', 'withdraw leave'],
    explain: 'Leave goes to the reporting manager in the app (or to HR where the shift template says so). A pending leave can be cancelled at once; an approved one is cancelled by asking the manager. HR can decide or cancel any leave from the dashboard.',
    inSowaka: 'Time office › Leave requests; managers decide in the app under Teams › Requests.',
  },

  // —— Attendance ——
  {
    key: 'late_mark', title: 'Late marks and grace time', topic: 'attendance', view: 'shifttypes', liveFrom: 'attendance_summary',
    aliases: ['late', 'late mark', 'late coming', 'grace', 'grace time', 'grace period', 'late in'],
    explain: 'A day is late when the first punch comes after the shift\'s start plus its grace time. Late marks are counted; whether they cost pay depends on the paid-days rules.',
    inSowaka: `${SETTINGS} Setup › Attendance › Shift templates (start time and grace); any deduction for lates is in Setup › Payroll › Paid days templates.`,
  },
  {
    key: 'early_exit', title: 'Early exits', topic: 'attendance', view: 'shifttypes',
    aliases: ['early exit', 'left early', 'early going', 'early out'],
    explain: 'A day the last punch comes before the shift\'s end (less any grace). Counted like lates, and docked only if the paid-days rules say so.',
    inSowaka: `${SETTINGS} Setup › Attendance › Shift templates; deductions in Setup › Payroll › Paid days templates.`,
  },
  {
    key: 'missed_punch', title: 'Missed punch', topic: 'attendance', view: 'attendance', liveFrom: 'attendance_summary',
    aliases: ['missed punch', 'missing punch', 'forgot to punch', 'no punch out', 'single punch'],
    explain: 'A day with only one punch, so the hours cannot be known. It shows as a missed punch once the shift has ended, counts as the shift template says until it is fixed, and the employee can ask for a correction. A single-punch day is not also late or early.',
    inSowaka: `${SETTINGS} Setup › Attendance › Shift templates (what a missed punch counts as); corrections are decided on Time office › Attendance corrections.`,
  },
  {
    key: 'regularisation', title: 'Attendance correction (regularisation)', topic: 'attendance', view: 'attendance', liveFrom: 'pending_requests',
    aliases: ['regularisation', 'regularization', 'regularize', 'regularise', 'attendance correction', 'correct attendance', 'fix day'],
    explain: 'A request to change how a day counts: a missed punch, a wrong time, or a day marked absent that should be full day, half day or leave. The employee asks with a note and the manager (or HR) decides. HR can also mark a day directly.',
    inSowaka: 'Employees ask in the app under Actions › Attendance › a day › Request Correction; decided on Time office › Attendance corrections; HR marks a day on the person\'s profile › Calendar.',
  },
  {
    key: 'out_of_location', title: 'Out-of-location punches (OOL)', topic: 'attendance', view: 'oolcheckins',
    aliases: ['ool', 'out of location', 'outside office', 'remote punch', 'field work', 'client visit', 'wfh punch', 'work from home'],
    explain: 'A punch taken away from every office, for field work, a client visit or working from home. Depending on the shift\'s policy it is either marked present with a remark or sent to the manager to approve, with the reason and where it was taken.',
    inSowaka: `${SETTINGS} Setup › Attendance › Shift templates (punch rules) and Setup › Attendance › Offices (where in-office is); the punches are on Time office › Punch log.`,
  },
  {
    key: 'geofence', title: 'Offices and geofence', topic: 'attendance', view: 'offices',
    aliases: ['geofence', 'geo fence', 'office radius', 'location check', 'geotag', 'gps punch'],
    explain: 'Each office is a point on the map with a radius; a geotagged punch inside it counts as in the office, one outside is out of location.',
    inSowaka: 'Setup › Attendance › Offices.',
  },
  {
    key: 'punch_format', title: 'How attendance is captured', topic: 'attendance', view: 'shifttypes',
    aliases: ['punch format', 'biometric', 'in-app punch', 'auto punch', 'present by default', 'attendance source', 'how is attendance taken'],
    explain: 'Each shift template says how its people\'s attendance comes in: punching in the app, a geotagged punch checked against the offices, a biometric device\'s import, or present by default with no punching.',
    inSowaka: `${SETTINGS} Setup › Attendance › Shift templates (punch format).`,
  },
  {
    key: 'face_check', title: 'Face check', topic: 'attendance', view: 'faceid',
    aliases: ['face check', 'face id', 'selfie punch', 'liveness', 'buddy punching'],
    explain: 'A selfie check at punch-in that confirms the person punching is the account\'s owner and is live, not a photo. It is off unless the company turns it on; people set it up at their next punch, and a failed check can be sent to the manager.',
    inSowaka: 'The Face check page (not in the menu for now; ask Suwi to open it).',
  },
  {
    key: 'absent', title: 'Absent', topic: 'attendance', view: 'companycalendar', liveFrom: 'attendance_summary',
    aliases: ['absent', 'absence', 'absenteeism', 'no show', 'not punched in'],
    explain: 'A working day with no punch and no approved leave. It is loss of pay unless corrected or covered by leave. Today is not over, so someone with no punch yet today is "not punched in yet", not absent.',
    inSowaka: 'Seen on Time office › Company calendar and each person\'s profile › Calendar; how it costs pay is in Setup › Payroll › Paid days templates.',
  },
  {
    key: 'shift_template', title: 'Shift templates', topic: 'attendance', view: 'shifttypes',
    aliases: ['shift', 'shift template', 'shift timing', 'general shift', 'night shift', 'default shift', 'assign shift'],
    explain: 'A shift template holds a group\'s timings, breaks, grace, late, half-day and absent rules, weekly offs, punch format, leave types and approval rules. One is the company Default for anyone not assigned, and a change of template starts the next day.',
    inSowaka: 'Setup › Attendance › Shift templates; assign one person on their profile, many through Suwi.',
  },

  // —— Engagement and wellness ——
  {
    key: 'connect_posts', title: 'Connect posts', topic: 'engagement', view: 'feed', liveFrom: 'engagement_summary',
    aliases: ['connect', 'feed', 'post', 'posts', 'company feed', 'announcement', 'hr notice', 'wall'],
    explain: 'Connect is the company feed in the app: HR notices, posts and photos, celebrations such as birthdays and work anniversaries, events to register for, and comments and likes. Announcements are posted as the company; posts can be pinned.',
    inSowaka: 'Engagement › Feed (post as the company, pin, hide); employees post from the app\'s Connect tab.',
  },
  {
    key: 'polls', title: 'Polls', topic: 'engagement', view: 'feed',
    aliases: ['poll', 'polls', 'survey', 'vote', 'pulse'],
    explain: 'A question with choices that people vote on in the feed. Results show the count for each choice; Suwi reads mood or sentiment only for groups large enough that no one can be singled out.',
    inSowaka: 'Posted on Engagement › Feed (or by employees from the app); Suwi can draft one.',
  },
  {
    key: 'recognition', title: 'Recognition and kudos', topic: 'engagement', view: 'feed', liveFrom: 'recognition_candidates',
    aliases: ['recognition', 'kudos', 'shout out', 'shoutout', 'appreciation', 'praise', 'reward'],
    explain: 'Thanking or praising a colleague in public: a kudos post on the feed, a recommendation, or a thank-you note in the Gratitude Garden. Suwi can suggest who to recognise from real evidence such as a review score, a game win or perfect attendance.',
    inSowaka: 'Kudos are posted from the app\'s Connect tab or on Engagement › Feed; Gratitude Garden is in the app\'s Games tab.',
  },
  {
    key: 'contests', title: 'Contests', topic: 'engagement', view: 'contests',
    aliases: ['contest', 'caption contest', 'photo contest', 'most likely to', 'challenge', 'votes'],
    explain: 'A post that invites entries or votes, such as a caption or photo contest, with a closing time and results. Votes can earn engagement points.',
    inSowaka: 'Engagement › Contests (results and starting one); people take part in the app\'s feed.',
  },
  {
    key: 'games', title: 'Games and leaderboards', topic: 'engagement', view: 'games',
    aliases: ['games', 'game', 'leaderboard', 'play', 'relay', 'team game', 'puzzle'],
    explain: 'Short games in the app, played solo, against colleagues, or in teams (Relay), with leaderboards. Which games show is a company setting.',
    inSowaka: 'Engagement › Games; employees play in the app\'s Games tab.',
  },
  {
    key: 'tournaments', title: 'Tournaments and Tournament TV', topic: 'engagement', view: 'games',
    aliases: ['tournament', 'cup', 'knockout', 'tournament tv', 'live tournament'],
    explain: 'A timed competition in one game with rounds and a champion, shown live on Tournament TV for the office screen.',
    inSowaka: 'Engagement › Games › a tournament (and Tournament TV); planned ones are on Engagement › Engagement plan.',
  },
  {
    key: 'points', title: 'Engagement points and rank', topic: 'engagement', view: 'games',
    aliases: ['points', 'engagement points', 'rank', 'my rank', 'point history'],
    explain: 'Points people earn for taking part (playing, posting, voting); their total sets their rank. Each person sees their points and rank on their profile in the app.',
    inSowaka: 'Seen in the app under My Profile › Rank; leaderboards are on Engagement › Games.',
  },
  {
    key: 'care', title: 'Care (wellbeing)', topic: 'engagement', view: 'appusage',
    aliases: ['care', 'wellbeing', 'well-being', 'wellness', 'meditation', 'breathing', 'sleep', 'stress'],
    explain: 'Short wellbeing exercises in the app: stretches, breathing, meditations, sleep sounds and writing prompts. What one person does there is private.',
    inSowaka: 'The app\'s Care tab, where the company has it on.',
  },
  {
    key: 'counselling', title: 'Counselling (Help)', topic: 'engagement', view: 'appusage',
    aliases: ['counselling', 'counseling', 'counsellor', 'therapy', 'eap', 'employee assistance', 'mental health', 'talk to someone'],
    explain: 'Private sessions with a counsellor that employees book themselves in the app. HR never sees who booked or what was said.',
    inSowaka: 'The app\'s Help tab, where the company has it on.',
  },
  {
    key: 'app_usage', title: 'App adoption', topic: 'engagement', view: 'appusage',
    aliases: ['app usage', 'adoption', 'active users', 'inactive', 'not using app', 'logged in', 'downloads'],
    explain: 'How many people have signed in, set up their profile, and use the app for attendance, requests and approvals, and who has gone quiet.',
    inSowaka: 'Engagement › App usage.',
  },
  {
    key: 'moderation', title: 'Reported posts and moderation', topic: 'engagement', view: 'feed',
    aliases: ['reported post', 'report post', 'moderation', 'flagged', 'inappropriate post', 'block user', 'hide post'],
    explain: 'Employees can report a post or comment and block someone. Reported content waits for HR, who decides whether to hide or remove it; Suwi never hides or removes content itself.',
    inSowaka: 'Engagement › Feed (reported posts).',
  },
  {
    key: 'policies', title: 'Policies in the app', topic: 'engagement', view: 'policies',
    aliases: ['policies', 'policy', 'handbook', 'acknowledge policy', 'code of conduct'],
    explain: 'The company\'s rules as employees read them in the app, a name and its points per policy. New joiners acknowledge them; anyone can ask HR about one.',
    inSowaka: 'Written on Setup › Policies › App policies; read in the app under Actions › View Policies.',
  },
  {
    key: 'support_tickets', title: 'Support tickets', topic: 'engagement', view: 'support',
    aliases: ['ticket', 'support ticket', 'helpdesk', 'hr query', 'grievance', 'raise ticket'],
    explain: 'A concern an employee raises with HR from the app, of a type HR set up, followed by a chat on it until it is resolved. Only people with a Support role see the tickets.',
    inSowaka: 'Support › Tickets; Support roles are given on People › Accesses.',
  },
];

/** The cards payroll_term reads this company's setting for. */
export const PAYROLL_TERMS = CARDS.filter((c) => c.setting);
/** Kept for payroll_term: the cards it explains are payroll ones. */
export type PayrollTerm = ExplainCard;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9&]+/g, ' ').trim();
/** Words that say nothing about which card is meant. */
const FILLER = new Set(['what', 'whats', 'is', 'are', 'the', 'a', 'an', 'of', 'in', 'on', 'for', 'and', 'or', 'to', 'how', 'does', 'do', 'mean', 'means', 'meaning', 'explain', 'tell', 'me', 'about', 'why', 'my', 'our', 'we', 'it', 'this', 'that', 'work', 'works', 'sowaka', 'with', 'can', 'i', 'you', 'should', 'when', 'where', 'who']);

/** How well a question matches a card: an exact name wins; then whole aliases, longest first; then single words. */
function cardScore(q: string, words: string[], c: ExplainCard): number {
  if (c.key === q || norm(c.title) === q || c.aliases.some((a) => norm(a) === q)) return 100;
  let s = 0;
  const padded = ` ${q} `;
  for (const a of [c.key.replace(/_/g, ' '), norm(c.title), ...c.aliases.map(norm)]) {
    if (a.length >= 2 && padded.includes(` ${a} `)) s = Math.max(s, 10 + a.length);
  }
  const hay = new Set(`${norm(c.title)} ${c.aliases.map(norm).join(' ')}`.split(' '));
  for (const w of words) if (w.length > 2 && hay.has(w)) s += 2;
  return s;
}

/** The best cards for a question, best first (at most `n`), with no weak matches. */
export function searchCards(text: string, n = 3, pool: ExplainCard[] = CARDS): ExplainCard[] {
  const q = norm(text);
  if (!q) return [];
  const words = q.split(' ').filter((w) => !FILLER.has(w));
  const ranked = pool.map((c) => ({ c, s: cardScore(q, words, c) })).filter((x) => x.s >= 4).sort((a, b) => b.s - a.s);
  if (!ranked.length) return [];
  // Keep the runners-up only when they are close: "what is LOP" wants LOP, not every card that says "pay".
  const top = ranked[0].s;
  return ranked.filter((x, i) => i === 0 || x.s >= top * 0.6).slice(0, n).map((x) => x.c);
}

/** The payroll card a question most likely means; undefined when nothing fits. */
export function findPayrollTerm(text: string): PayrollTerm | undefined {
  return searchCards(text, 1, PAYROLL_TERMS)[0];
}
