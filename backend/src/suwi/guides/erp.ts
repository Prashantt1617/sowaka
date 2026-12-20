import type { FeatureGuide } from './index';

export const erp: FeatureGuide = {
  key: 'erp',
  title: 'ERP (sales, purchases, stock, production, accounts)',
  area: 'settings',
  covers: 'the business side of a manufacturing company: customers, quotes, sales orders, invoices, what customers owe, vendors, purchase orders, bills, stock and warehouses, work orders, bills of materials, quality checks, profit and loss, GST',
  views: ['erp', 'erpsales', 'erppurchases', 'erpinventory', 'erpmfg', 'erpaccounts'],
  apis: [/^\/admin\/erp(\/|$)/],
  how: [
    'ERP exists only for companies that have it switched on. When its data says it is not available, say ERP is not switched on for this company.',
    'Every record is a document of one kind (GET /admin/erp/docs?kind=invoice, quote, salesorder, challan, receipt, customer, request, po, grn, bill, vendorpayment, expense, vendor, item, warehouse, bom, workorder, qc, stockmove; several kinds comma-separated; q searches numbers, names and items).',
    'Amounts are in rupees. An invoice or bill is overdue when it is not paid and its due date has passed; what is still owed is total less paid.',
    'GET /admin/erp/summary answers "how is the business doing" and what is waiting; GET /admin/erp/accounts?month=YYYY-MM gives that month\'s profit and loss, GST and ageing. Salaries there are the month\'s pay run, so never quote one person\'s salary from it.',
    'Stock is per item and per warehouse (data.stock); an item is low when its total is below data.reorder.',
  ],
  recipes: [
    { ask: 'who owes us the most, overdue invoices', do: 'Read GET /admin/erp/docs?kind=invoice, keep those not paid, and rank by total less paid; say how many days each is past due.' },
    { ask: 'what is low on stock, what should we reorder', do: 'Read GET /admin/erp/docs?kind=item and list items whose stock total is below their reorder level, with how many short.' },
    { ask: 'how did we do last month, profit', do: 'Read GET /admin/erp/accounts?month=<that month> and answer from its sales, gross profit and net profit.' },
  ],
};
