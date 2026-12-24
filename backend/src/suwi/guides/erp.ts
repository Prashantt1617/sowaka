import type { FeatureGuide } from './index';

export const erp: FeatureGuide = {
  key: 'erp',
  title: 'ERP (orders, production, stock, purchase, quality, maintenance, finance)',
  area: 'settings',
  covers: 'the factory side of a manufacturing company: customer orders and where each one is stuck, production lines and their crews, work orders, materials and stock, purchase orders and suppliers, inspections and rejections, machines and breakdowns, invoices, what customers owe, supplier bills, labour cost per unit and product margins',
  views: ['erp', 'erpsales', 'erpmfg', 'erpinventory', 'erppurchases', 'erpquality', 'erpmaint', 'erpaccounts'],
  apis: [/^\/admin\/erp(\/|$)/],
  how: [
    'ERP exists only for companies that have it switched on. When its data says it is not available, say ERP is not switched on for this company; when the board says setUp false, say ERP is not set up yet.',
    'GET /admin/erp/board has everything, already worked out: orders (each with six steps Material, Crew, Production, Quality, Dispatch, Payment as [state, text, module, action]; state bad means it stops the order), lines (crewIn, gap = people short, down = a broken machine), materials (stock, need, status Short/Low/On order/Enough), pos, insp, machines, jobs, products (margin), finance, tasks (stop, ready, routine) and people.',
    'People are the company\'s own employees: team is their department (Line 1, Stores, Quality…), status In / On leave / Absent is today\'s punch, approved leave or HR\'s mark. Labour per unit comes from the line crews\' payslips in the last month with a pay run, so never quote one person\'s salary from it.',
    'Amounts are in rupees, before GST.',
  ],
  recipes: [
    { ask: 'what is stopping orders, what is late', do: 'Read GET /admin/erp/board and answer from tasks.stop (what stops which orders) and each order\'s steps marked bad.' },
    { ask: 'which line is short, who is in on the line', do: 'Read GET /admin/erp/board: lines[].gap and crewIn, and people with that team and status In.' },
    { ask: 'what is short in stock, what should we order', do: 'Read GET /admin/erp/board materials and list those with status Short or Low, with stock against need.' },
    { ask: 'who owes us, what is our margin', do: 'Read GET /admin/erp/board: orders with an unpaid invoice (inv.paid false) by value, and products[].margin.' },
  ],
};
