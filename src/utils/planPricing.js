const ANNUAL_DISCOUNT_PERCENT = 20;
const ANNUAL_TERM_MONTHS = 12;

function withPlanPricing(plan) {
  const monthlyPrice = Number(plan.price_ksh);
  const annualPrice = Math.round(
    monthlyPrice * ANNUAL_TERM_MONTHS * (1 - ANNUAL_DISCOUNT_PERCENT / 100)
  );

  return {
    ...plan,
    price_ksh: monthlyPrice,
    annual_monthly_price_ksh: annualPrice / ANNUAL_TERM_MONTHS,
    annual_price_ksh: annualPrice,
    annual_discount_percent: ANNUAL_DISCOUNT_PERCENT,
    annual_term_months: ANNUAL_TERM_MONTHS,
  };
}

module.exports = { withPlanPricing };
