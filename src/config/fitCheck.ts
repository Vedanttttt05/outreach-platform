// The local model's check of what a company actually does (services/fitCheck.ts). Edit freely.
// The kinds of company and the prompt are each field's (config/fields/); points are SCORE_POINTS in keywords.ts.

/** Homepage text sent to the model. */
export const FIT_CHECK_TEXT_CHARS = 2_000;

/**
 * Words that describe a kind of software rather than name one: "ERP software" or "CRM platform" from a
 * company that builds them for clients is not a product of its own.
 */
export const GENERIC_PRODUCT_WORDS = [
  'a', 'an', 'the', 'our', 'and', 'for', 'of', 'with',
  'ai', 'analytics', 'app', 'apps', 'application', 'applications', 'automation', 'billing', 'blockchain',
  'business', 'cloud', 'consulting', 'crm', 'custom', 'dashboard', 'data', 'design', 'development', 'digital',
  'ecommerce', 'enterprise', 'erp', 'hrms', 'infotech', 'inventory', 'iot', 'it', 'lms', 'management',
  'marketing', 'mobile', 'online', 'platform', 'platforms', 'portal', 'pos', 'product', 'products', 'saas',
  'security', 'service', 'services', 'smart', 'software', 'softwares', 'solution', 'solutions', 'suite', 'system',
  'systems', 'tech', 'technologies', 'technology', 'tool', 'tools', 'web', 'website', 'websites',
];
