import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { selectSources, type DiscoverOptions } from '../src/jobs/discover.js';
import { activeField, fieldId, profileSchema, setActiveProfile } from '../src/services/activeProfile.js';
import { rescored } from '../src/services/rescore.js';
import { groupBySendability } from '../src/services/review.js';
import { scoreCompany, scoreTotals } from '../src/services/scorer.js';
import { IN_TOUCH, ORDER, PEOPLE, SITES, SITUATIONS, type OtherField } from './fixtures/otherFields.cases.js';
import { STUDENT } from './profile.setup.js';

// Company types, their points, who to email and the source order are for software only. Everyone else keeps
// exactly what they had: see fixtures/otherFields.cases.ts for where the expected values come from.

interface Golden {
  /** "<site> · <situation>": "<score>/<fit score> <items> [product name]". */
  scores: Record<string, string>;
  /** Companies in the order they're emailed, with why the ones at the end wait. */
  order: { confirmed: string[]; any: string[] };
  sources: { plain: string[]; withKeys: string[]; withFiles: string[] };
}
const golden = JSON.parse(readFileSync(new URL('./fixtures/otherFields.golden.json', import.meta.url), 'utf8')) as Record<OtherField, Golden>;

const settings = env as { GEOAPIFY_API_KEY?: string; FOURSQUARE_API_KEY?: string };
afterEach(() => {
  setActiveProfile(STUDENT);
  delete settings.GEOAPIFY_API_KEY;
  delete settings.FOURSQUARE_API_KEY;
});

describe.each(Object.keys(PEOPLE) as OtherField[])('%s is untouched by what software does', (key) => {
  it('scores companies as before', () => {
    setActiveProfile(profileSchema.parse(PEOPLE[key]));
    const scores = Object.fromEntries(
      Object.entries(SITES).flatMap(([site, text]) =>
        Object.entries(SITUATIONS).map(([name, s]) => {
          const read = scoreCompany({ text, careersText: s.careers ?? '', emailConfidences: s.contacts, productCompany: s.productCompany });
          const kind = s.verdict === 'good' ? activeField().fitCheck.good[0] : s.verdict;
          const { breakdown, productName, companyType } = rescored(
            {
              scoreBreakdown: read.breakdown as never,
              fitCheck: kind === null ? null : { kind, product: s.product ?? null, relevantWork: s.relevant ?? false, reason: 'Says so.', model: 'm', textHash: 'h', checkedAt: '2026-12-01', field: fieldId() },
              productSignals: s.signals ?? null,
              productCompany: s.productCompany ?? false,
              productName: s.productName ?? null,
              domain: s.domain ?? 'nova.example',
              pickedAt: s.picked ? new Date() : null,
              // Left over from a time in software: worth nothing here.
              source: 'YC',
              typeByYou: 'AGENCY',
              hiring: s.hiring ?? null,
              openings: [{ title: 'Backend intern', url: 'https://nova.example/careers', location: null, source: 'site' }],
            },
            s.contacts,
          );
          expect(companyType).toBeNull();
          const { score, fitScore } = scoreTotals(breakdown);
          const items = breakdown.map((item) => `${item.key}${item.points >= 0 ? '+' : ''}${item.points}`).join(' ');
          return [`${site} · ${name}`, `${score}/${fitScore} ${items}${productName ? ` [${productName}]` : ''}`.trim()];
        }),
      ),
    );
    expect(scores).toEqual(golden[key].scores);
  });

  it('emails companies in the same order, and holds back the same ones', () => {
    setActiveProfile(profileSchema.parse(PEOPLE[key]));
    const order = (confirmedOnly: boolean) =>
      groupBySendability(ORDER, IN_TOUCH, confirmedOnly).groups.map(
        (g) => `${g.best.id}${g.hold ? ` ${g.hold}` : ''}${g.others.length ? ` (then ${g.others.map((o) => o.id).join(', ')})` : ''}`,
      );
    expect({ confirmed: order(true), any: order(false) }).toEqual(golden[key].order);
  });

  it('searches the same sources, maps included, in the same order', () => {
    setActiveProfile(profileSchema.parse(PEOPLE[key]));
    const sources = (options: DiscoverOptions) => selectSources(options, []).map((source) => source.name);
    const plain = sources({});
    settings.GEOAPIFY_API_KEY = 'key';
    settings.FOURSQUARE_API_KEY = 'key';
    expect({ plain, withKeys: sources({}), withFiles: sources({ mcaFile: 'mca.csv', listFile: 'list.csv' }) }).toEqual(golden[key].sources);
  });
});
