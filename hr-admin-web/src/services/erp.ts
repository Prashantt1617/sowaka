// Sowaka ERP (company feature `erp`): a factory board that follows each customer order from material to
// payment. Everything is worked out on the server (backend services/erp.service.ts board()); people,
// attendance, leave and pay come from Sowaka itself.
import { api } from './http';

export type StepState = 'done' | 'now' | 'bad' | 'todo';
/** [state, short text, module, action when it needs someone]. */
export type Step = [StepState, string, string, string];
export const STEP_NAMES = ['Material', 'Crew', 'Production', 'Quality', 'Dispatch', 'Payment'] as const;
export type StepName = (typeof STEP_NAMES)[number];

export type ErpOrder = {
  id: string; cust: string; prod: string; prodName: string; qty: number; due: string; sent: string | null;
  inv: { id: string; date: string; paid: boolean } | null;
  value: number; stage: string; wo: { id: string; line: string; made: number } | null;
  steps: Record<StepName, Step>; next: string;
};
export type ErpWo = { id: string; so: string; line: string; made: number; cust: string; prodName: string; qty: number; left: number; state: [string, 'good' | 'warn' | 'bad' | '']; active: boolean };
export type ErpLine = { name: string; crewIn: number; gap: number; down: { id: string; mach: string } | null; ok: boolean; active: { wo: string; order: string; prodName: string; made: number; qty: number } | null; unitsAhead: number };
export type ErpMaterial = { key: string; name: string; unit: string; cost: number; min: number; sup: string; step: number; stock: number; need: number; status: 'Short' | 'Low' | 'On order' | 'Enough'; coming: string | null; suggest: number };
export type ErpPo = { id: string; mat: string; matName: string; qty: number; unit: string; sup: string; due: string; got: string | null; paid: boolean; value: number; status: 'Received' | 'Overdue' | 'On the way' };
export type ErpInspection = { id: string; wo: string; res: 'Waiting' | 'Passed' | 'Rework'; by: string; date: string; rej: number; why?: string; order: string; cust: string; prodName: string; units: number };
export type ErpMachine = { name: string; line: string; up: number; last: string; downJob: string | null };
export type ErpJob = { id: string; mach: string; what: string; kind: 'Breakdown' | 'Planned'; due: string; by: string; done: string | null };
export type ErpPerson = { userId: string; name: string; employeeId: string; team: string; role: string; status: 'In' | 'On leave' | 'Absent'; inAt: string; movedTo: string; skills: string[] };
export type ErpProduct = { key: string; name: string; price: number; matCost: number; labour: number | null; overhead: number; margin: number | null; bom: { mat: string; name: string; qty: number; unit: string; cost: number }[] };
export type ErpTask = { act: string; view?: string; what: string; for: string; module: string };

export type ErpBoard = {
  setUp: true;
  today: string;
  month: string;
  company: string;
  need: number;
  lineNames: string[];
  skillNames: Record<string, string>;
  orders: ErpOrder[];
  wos: ErpWo[];
  lines: ErpLine[];
  materials: ErpMaterial[];
  finished: { key: string; name: string; ready: number; waiting: number }[];
  pos: ErpPo[];
  insp: ErpInspection[];
  machines: ErpMachine[];
  jobs: ErpJob[];
  products: ErpProduct[];
  suppliers: { name: string; supplies: string; leadDays: number; onTime: number }[];
  people: ErpPerson[];
  tasks: { stop: ErpTask[]; ready: ErpTask[]; routine: ErpTask[] };
  sowaka: { leave: number; corrections: number; claims: number; run: { month: string; status: string; people: number; amount: number } | null };
  finance: { invoiced: number; toCollect: number; billsToPay: number; labour: { month: string; people: number; cost: number; units: number; perUnit: number; status: string } | null };
};
export type ErpBoardAnswer = ErpBoard | { setUp: false; today: string };

export const erpBoard = () => api<{ data: ErpBoardAnswer }>('/admin/erp/board').then((r) => r.data);
export const erpAct = (action: string, body: Record<string, unknown> = {}) =>
  api<{ data: { message: string; order?: string } }>('/admin/erp/act', { method: 'POST', body: { action, ...body } }).then((r) => r.data);
export const erpReset = () => api<{ data: { message: string } }>('/admin/erp/reset', { method: 'POST' }).then((r) => r.data);
