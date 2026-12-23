import { customField, type CustomFieldInput } from './custom.js';
import { design } from './design.js';
import { engineering } from './engineering.js';
import { finance } from './finance.js';
import { marketing } from './marketing.js';
import { software } from './software.js';
import type { Field, FieldKey } from './types.js';

export type { CustomFieldInput } from './custom.js';
export { FIELD_KEYS, matchesName, type BigCompany, type Field, type FieldKey, type OpeningRules, type Targeting, type Term } from './types.js';

/** The fields that come with the app, in the order the Setup page lists them. */
export const FIELDS: Readonly<Record<Exclude<FieldKey, 'custom'>, Field>> = { software, design, marketing, finance, engineering };

export const fieldFor = (key: FieldKey, custom: CustomFieldInput): Field => (key === 'custom' ? customField(custom) : FIELDS[key]);
