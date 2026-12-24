/** Extra modules a branch can switch on. Billing, stock, purchases, customers and reports are always on. */
export const BUSINESS_MODULES = [
  { code: 'batch_expiry', name: 'Batch & Expiry (FEFO)', release: 'R2', description: 'Track expiry dates per batch and sell the earliest expiring stock first.' },
  { code: 'production', name: 'Recipes & Production', release: 'R3', description: 'Turn raw ingredients into finished products and track the yield.' },
  { code: 'custom_orders', name: 'Custom & Pre-Orders', release: 'R3', description: 'Take advance payments and delivery dates for custom and bulk orders.' },
  { code: 'seasonal_pricing', name: 'Seasonal Pricing & Offers', release: 'R3', description: 'Schedule festival discounts and time-bound prices.' },
  { code: 'serial_warranty', name: 'Serial & Warranty', release: 'R3', description: 'Record IMEI or serial numbers and warranty periods at sale.' },
  { code: 'restaurant', name: 'Tables & Kitchen', release: 'R3', description: 'Manage tables and send orders to the kitchen.' },
  { code: 'compliance', name: 'Compliance Records', release: 'R3', description: 'Keep licences and documents, and restrict sales that need them.' },
];
export const MODULE_CODES = BUSINESS_MODULES.map((module) => module.code);
