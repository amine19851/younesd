const { db } = require('../db');
const { fromCents } = require('../money');

function getLiveTickerData() {
  try {
    const today = new Date().toISOString().split('T')[0];

    // 1. Daily Revenue
    const revenueRow = db
      .prepare(
        `
      SELECT COALESCE(SUM(amountCents), 0) as totalCents 
      FROM documents 
      WHERE type = 'sale' AND (status IS NULL OR status != 'cancelled') AND date LIKE ?
    `
      )
      .get(`${today}%`);
    const dailyRevenueCents = revenueRow ? revenueRow.totalCents || 0 : 0;

    // 2. Recent Transactions Count
    const countRow = db
      .prepare(
        `
      SELECT COUNT(*) as cnt 
      FROM documents 
      WHERE type = 'sale' AND (status IS NULL OR status != 'cancelled') AND date LIKE ?
    `
      )
      .get(`${today}%`);
    const recentTransactionsCount = countRow ? countRow.cnt || 0 : 0;

    // 3. Daily Profit (estimated at 20% margin)
    const dailyProfitCents = Math.round(dailyRevenueCents * 0.2);

    return {
      dailyRevenue: fromCents(dailyRevenueCents),
      dailyProfit: fromCents(dailyProfitCents),
      recentTransactionsCount,
    };
  } catch (err) {
    console.error('Error calculating live ticker stats:', err);
    return { dailyRevenue: 0, dailyProfit: 0, recentTransactionsCount: 0 };
  }
}

module.exports = { getLiveTickerData };
