/** What people may do in a shop. Endpoints name what they need; the roles below say who has it. */
export const PERMISSIONS = {
  'business.manage': 'Business profile, taxes, preferences and plan',
  'staff.manage': 'Invite staff and change their roles',
  'item.view': 'See items and prices',
  'item.manage': 'Add, change, import and delete items',
  'cost.view': 'See cost prices',
  'stock.view': 'See the stock',
  'stock.manage': 'Adjust and import stock',
  'register.manage': 'Add and change registers',
  'pos.use': 'Open and close registers, and bill',
  'sale.discount': 'Give more discount than a cashier may',
  'sale.view': 'See invoices and returns',
  'sale.return': 'Take goods back and pay refunds',
  'sale.cancel': 'Cancel a bill on the day it was made',
  'customer.view': 'See customers and what they bought',
  'customer.add': 'Add customers',
  'customer.manage': 'Change and delete customers',
  'report.view': 'See sales, item and tax reports',
  'expense.add': 'Add expenses, and change them until they are approved',
  'expense.approve': 'Approve and reverse expenses',
  'income.add': 'Add income, and change it until it is approved',
  'income.approve': 'Approve and reverse income',
  'account.manage': 'See and change the accounts of the business: cash, bank, UPI and card',
} as const;
export type Permission = keyof typeof PERMISSIONS;

const ALL = Object.keys(PERMISSIONS) as Permission[];
const NOT_MANAGER: Permission[] = ['business.manage', 'expense.approve', 'income.approve', 'account.manage'];

export const ROLE_CODES = ['owner', 'manager', 'cashier', 'inventory', 'accountant'] as const;
export type RoleCode = (typeof ROLE_CODES)[number];
export const ROLES: Record<RoleCode, { name: string; description: string; permissions: Permission[] }> = {
  owner: { name: 'Owner', description: 'Everything, also the plan and the settings of the business.', permissions: ALL },
  manager: { name: 'Manager', description: 'Runs the store: items, stock, billing, refunds, expenses, income and staff.', permissions: ALL.filter((one) => !NOT_MANAGER.includes(one)) },
  cashier: { name: 'Cashier', description: 'Bills at a register. Sees no cost prices, pays no refunds and cancels no bills.', permissions: ['item.view', 'stock.view', 'pos.use', 'sale.view', 'customer.view', 'customer.add'] },
  inventory: { name: 'Inventory', description: 'Looks after items and stock.', permissions: ['item.view', 'item.manage', 'cost.view', 'stock.view', 'stock.manage'] },
  accountant: { name: 'Accountant', description: 'Looks after the accounts and approves expenses and income. Sees items, stock, invoices, customers, closings and reports.', permissions: ['item.view', 'cost.view', 'stock.view', 'sale.view', 'customer.view', 'report.view', 'expense.add', 'expense.approve', 'income.add', 'income.approve', 'account.manage'] },
};

/** An unknown role may do nothing. */
export const roleOf = (code: string) => (ROLES as Partial<Record<string, (typeof ROLES)[RoleCode]>>)[code] ?? { name: code, description: '', permissions: [] };
