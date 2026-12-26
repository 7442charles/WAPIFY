const assert = require('node:assert/strict');
const test = require('node:test');
const { withPlanPricing } = require('../src/utils/planPricing');

test('annual prices apply a 20% discount for 12 months', () => {
  const prices = [500, 900, 1800].map((price_ksh) => (
    withPlanPricing({ price_ksh })
  ));

  assert.deepEqual(
    prices.map((plan) => [plan.annual_monthly_price_ksh, plan.annual_price_ksh]),
    [[400, 4800], [720, 8640], [1440, 17280]]
  );
  assert.equal(prices[0].annual_discount_percent, 20);
  assert.equal(prices[0].annual_term_months, 12);
});

test('free plans remain free on annual pricing', () => {
  const plan = withPlanPricing({ price_ksh: 0 });

  assert.equal(plan.annual_monthly_price_ksh, 0);
  assert.equal(plan.annual_price_ksh, 0);
});
