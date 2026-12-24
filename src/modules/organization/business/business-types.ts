/** Same codes as the public site. The type only chooses starting settings; no code depends on it. See docs/01. */
export const INDUSTRIES = ['grocery', 'bakery', 'clothing', 'electronics', 'restaurant', 'pharmacy', 'hardware', 'general'] as const;
export const VERTICALS = ['retail', 'restaurant'] as const;

export const LANGUAGES = ['en'] as const;
export const DATE_FORMATS = ['dd MMM yyyy', 'dd/MM/yyyy', 'dd-MM-yyyy', 'dd.MM.yyyy', 'EEE, dd MMM yyyy', 'MM/dd/yyyy', 'MMM dd, yyyy', 'yyyy-MM-dd'] as const;

export type Vertical = (typeof VERTICALS)[number];

export interface BusinessType {
  code: string;
  label: string;
  /** Starting modules of the first branch. */
  modules: string[];
}

export const BUSINESS_TYPES: Record<Vertical, BusinessType[]> = {
  retail: [
    { code: 'grocery', label: 'Grocery & Departmental Store', modules: ['batch_expiry'] },
    { code: 'bakery', label: 'Bakery & Sweet Shop', modules: ['batch_expiry', 'production', 'custom_orders'] },
    { code: 'clothing', label: 'Apparel, Footwear & Fashion', modules: ['seasonal_pricing'] },
    { code: 'electronics', label: 'Electronics, Mobile & Appliances', modules: ['serial_warranty'] },
    { code: 'hardware', label: 'Hardware, Stationery & Gifts', modules: [] },
    { code: 'pharmacy', label: 'Medical Retail (Compliance Gated)', modules: ['batch_expiry', 'compliance'] },
    { code: 'general', label: 'General Retail Store', modules: [] },
  ],
  restaurant: [
    { code: 'restaurant', label: 'Fine Dining & Family Restaurant', modules: ['restaurant'] },
    { code: 'cafe', label: 'Cafe, Coffee Shop & Juice Bar', modules: ['restaurant'] },
    { code: 'qsr', label: 'Quick Service & Takeaway (QSR)', modules: ['restaurant'] },
    { code: 'bakery', label: 'Bakery Cafe & Dessert Parlor', modules: ['restaurant', 'batch_expiry', 'production'] },
  ],
};

export const findBusinessType = (vertical: Vertical, code: string) =>
  (BUSINESS_TYPES[vertical] as BusinessType[] | undefined)?.find((type) => type.code === code);
