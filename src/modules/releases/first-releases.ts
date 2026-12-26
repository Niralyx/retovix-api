import type { EntryCategory, Release, ReleasePriority, ReleaseStatus } from './releases.schemas';

type Plan = Pick<Release, 'number' | 'name' | 'description' | 'status' | 'priority' | 'entries'>;

const all = (category: EntryCategory, texts: string[]) => texts.map((text) => ({ category, text }));
const version = (number: string, name: string, description: string, entries: Release['entries'], status: ReleaseStatus = 'planned', priority: ReleasePriority = 'medium'): Plan =>
  ({ number, name, description, status, priority, entries });

/**
 * What a new installation starts with. Afterwards the owner console is the place to change versions, not this file.
 * Version 1.0 waits for our team to publish it, so that its date is the real one. Reasons and details: docs/17.
 */
export const FIRST_RELEASES: Plan[] = [
  version('1.0', 'First Release', 'Everything a shop needs to bill, keep its stock and see its sales.', [
    ...all('feature', [
      'Billing screen with search, barcode scan, discounts, and cash, card, UPI or split payment',
      'Hold a bill and continue it later',
      'Receipts and GST invoices to print, with bill numbers that continue without gaps',
      'Returns with refund and credit note, and cancelling a bill',
      'POS registers that open and close with counted cash, and cash in and out',
      'Items with variants, pictures and barcodes, and import from Excel or CSV',
      'Several stores, each with its own stock, registers and address on the bills',
      'Your own categories, units, brands and manufacturers',
      'Stock on hand, a list of items that run low, adjustments with a reason, and opening stock from a file',
      'Customers with GSTIN and everything they bought',
      'Sales, best-selling items and tax reports, with download',
      'A copy of all your data as one Excel file',
      'GST registration, tax rates and HSN codes',
      'Staff invitations, ready-made roles and access per store',
    ]),
    ...all('security', ['A private database for every business', 'The server checks the role of each person at every step']),
  ], 'testing', 'high'),

  version('2.0', 'Core POS Enhancements', 'Fewer stops at the counter: billing without internet, sales on credit, and receipts the way you want them.', [
    ...all('feature', [
      'Billing goes on without internet and is sent later',
      'Credit sales, part payments and a page for payments received',
      'Exchange items in one step',
      'A manager can approve a return or discount on the cashier’s screen',
      'IGST for customers in other states',
      'Receipt settings: logo, footer text, paper size and number series',
      'Receipts by email and WhatsApp link',
      'Pay your Retovix plan online',
    ]),
    ...all('improvement', ['Barcodes of weighing scales are read with their weight', 'Prices can be changed on a bill by those who may']),
  ], 'planned', 'high'),

  version('3.0', 'Advanced Inventory', 'Know what is on the shelf, how old it is and where it goes.', [
    ...all('feature', [
      'Batches with expiry dates, earliest expiry sold first',
      'Serial and IMEI numbers with warranty',
      'Low-stock alerts',
      'Stock transfers between stores, from request to receipt',
      'Stock count with a difference report',
      'Recipes and production for bakeries and kitchens',
      'Bundles, packs and unit conversion',
      'Barcode label printing',
      'Stock value, slow items and wastage reports',
    ]),
    ...all('improvement', ['Change many items at once']),
  ], 'planned', 'high'),

  version('4.0', 'Purchasing and Suppliers', 'From the order to the paid supplier bill.', [
    ...all('feature', [
      'Suppliers with contacts, terms and balance',
      'Purchase orders with approval',
      'Goods receipts, also for part deliveries',
      'Supplier bills, payments and returns',
      'Freight and other costs added to the item cost',
      'Order suggestions from sales and low stock',
      'Purchase and supplier reports',
    ]),
    ...all('improvement', ['Preferred supplier on each item', 'Import suppliers from a file']),
  ], 'planned', 'high'),

  version('5.0', 'Customers, Loyalty and Orders', 'Bring customers back, and take orders for later.', [
    ...all('feature', [
      'Customer groups with their own price lists',
      'Offers, coupons and festival prices',
      'Loyalty points, gift cards and store credit',
      'Advance orders with deposit and delivery date, for cakes and furniture',
      'Tables, kitchen tickets and split bills for restaurants',
      'Quotations and order enquiries',
      'Customer feedback',
    ]),
    ...all('improvement', ['Import customers from a file', 'Credit limits and account statements']),
  ]),

  version('6.0', 'Multi-Branch Management', 'Run many stores from one place.', [
    ...all('feature', [
      'One catalogue with prices per store',
      'Regions and groups of stores',
      'Custom roles and approval rules',
      'A log of who changed what',
      'Central warehouse with bins, picking and dispatch',
      'Staff shifts and attendance',
    ]),
    ...all('improvement', ['Compare stores side by side', 'Copy settings from one store to another']),
  ]),

  version('7.0', 'Analytics', 'See why sales go up or down, not only that they do.', [
    ...all('feature', [
      'Dashboards you arrange yourself',
      'Profit and margin by item, category and store',
      'Sales by staff member and by hour',
      'Customer return rate and basket reports',
      'Reports by email on a schedule',
      'Goals per store and staff member',
    ]),
    ...all('improvement', ['PDF and Excel download for every report']),
    ...all('performance', ['Long periods load from daily totals']),
  ]),

  version('8.0', 'Finance and Accounting', 'Ready for your accountant and for GST filing.', [
    ...all('feature', [
      'Expenses with categories and bills attached',
      'Cash book and bank accounts',
      'Profit and loss',
      'Files for GSTR-1 and GSTR-3B',
      'E-invoice and e-way bill',
      'TDS and TCS',
      'Export to Tally',
      'Open amounts of customers and suppliers by age',
      'Several currencies',
    ]),
    ...all('security', ['Closed months cannot be changed']),
  ]),

  version('9.0', 'Automation and Integrations', 'Sell online too, and let routine work run on its own.', [
    ...all('feature', [
      'Online store and mobile ordering with the same stock',
      'Card terminals and UPI payments confirmed by the bank',
      'Email from your own mail server, SMS and WhatsApp messages',
      'Payment and expiry reminders',
      'Rules that act on their own, such as an alert for a large refund',
      'Connections for other programs: API keys and webhooks',
      'Notification centre',
      'Documents: licences and bills with expiry reminders',
    ]),
  ], 'planned', 'low'),

  version('10.0', 'Enterprise and Intelligent Platform', 'For large chains, with help that thinks ahead.', [
    ...all('feature', [
      'Sales forecasts and order proposals',
      'Warnings about unusual refunds, discounts and stock losses',
      'Questions about your business answered in plain words',
      'Custom fields and workflows',
      'Your own web address and brand',
      'More languages',
    ]),
    ...all('security', ['Sign-in with your company account', 'Two-step sign-in for all staff', 'Choose where your data is stored']),
  ], 'planned', 'low'),
];
