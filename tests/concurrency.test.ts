import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runWithConcurrency } from '../src/lib/registries.ts';

describe('runWithConcurrency', () => {
  it('caps active workers and preserves item order', async () => {
    let active = 0;
    let peak = 0;
    const inputs = [10, 20, 30, 40, 50, 60, 70];

    const results = await runWithConcurrency(inputs, 3, async (val, idx) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 15));
      active -= 1;
      return `${idx}:${val * 2}`;
    });

    assert.ok(peak <= 3, `expected peak <= 3, got ${peak}`);
    assert.deepEqual(results, ['0:20', '1:40', '2:60', '3:80', '4:100', '5:120', '6:140']);
  });
});
