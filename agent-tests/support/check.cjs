const assert = require('node:assert/strict');
const { isDeepStrictEqual } = require('node:util');
const { test } = require('node:test');

// Only an exact, recorded observation can be marked TODO. Exceptions, unrelated
// failures and other results always fail. A fixed behavior automatically passes.
function regression(id, name, expected, observed, exercise) {
  assert.ok(!isDeepStrictEqual(expected, observed), 'Expected and observed results must differ');
  test('[' + id + '] ' + name, async t => {
    const actual = await exercise(t);
    if (isDeepStrictEqual(actual, expected)) {
      t.diagnostic('Now passing. Retire this baseline and keep the assertion.');
      return;
    }
    if (process.env.AGENT_STRICT !== '1' && isDeepStrictEqual(actual, observed)) {
      t.todo('Reproduced ' + id + ' (see PRODUCTION_PLAN.md). Run --strict for the diff.');
      return;
    }
    assert.deepStrictEqual(actual, expected, id + ' • ' + name);
  });
}

module.exports = { regression };
