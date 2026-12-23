// The plan guide must stay true: every JSON example in it is a valid plan, and it names every field the schema allows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { checkPlan, PLAN_SCHEMA } from '../src/model.js';

const guide = fs.readFileSync(new URL('../docs/plan-guide.md', import.meta.url), 'utf8');

test('every JSON example in the plan guide passes the plan check', () => {
  const blocks = [...guide.matchAll(/```json\r?\n([\s\S]*?)```/g)].map((m) => JSON.parse(m[1]));
  assert.ok(blocks.length >= 12);
  for (const block of blocks) assert.deepEqual(checkPlan([block].flat()).problems, [], JSON.stringify(block));
});

test('the plan guide names every action, field and allowed value of the schema', () => {
  for (const step of PLAN_SCHEMA.items.oneOf) {
    for (const [field, spec] of Object.entries(step.properties)) {
      assert.ok(guide.includes(`\`${field}\``), `field ${field} is not in the guide`);
      for (const value of spec.enum ?? [spec.const].filter(Boolean)) assert.ok(guide.includes(`\`${value}\``), `value ${value} is not in the guide`);
    }
  }
});
