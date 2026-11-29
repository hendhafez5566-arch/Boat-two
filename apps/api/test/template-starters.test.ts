import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTemplateDraft } from '../src/messaging/template-draft';
import {
  starterIndustries,
  starterPurposes,
  starterTemplates,
} from '../../web/components/business/template-starters';

test('starter templates cover every filter and pass draft validation in both languages', () => {
  assert.equal(new Set(starterTemplates.map(item => item.name)).size, starterTemplates.length);
  assert.deepEqual(
    new Set(starterTemplates.map(item => item.sector)),
    new Set(starterIndustries.slice(1).map(([key]) => key)),
  );
  assert.deepEqual(
    new Set(starterTemplates.map(item => item.purpose)),
    new Set(starterPurposes.slice(1).map(([key]) => key)),
  );

  for (const item of starterTemplates) {
    for (const [language, body, examples] of [
      ['ar', item.body, item.examples],
      ['en', item.bodyEn, item.examplesEn],
    ]) {
      assert.doesNotThrow(() => parseTemplateDraft({
        name: item.name,
        category: item.category,
        language,
        body,
        examples: examples ? examples.split('\n') : [],
      }), `${item.name} (${language})`);
    }
  }
});
