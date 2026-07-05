const { db } = require('../db');

function getLiveTickerData() {
  try {
    const today = new Date().toISOString().split('T')[0];

    // 1. Daily Revenue
    const revenueRow = db
      .prepare(
        `
      SELECT SUM(amount) as total 
      FROM documents 
      WHERE type = 'sale' AND date LIKE ?
    `
      )
      .get(`${today}%`);
    const dailyRevenue = revenueRow ? revenueRow.total || 0 : 0;

    // 2. Recent Transactions Count
    const countRow = db
      .prepare(
        `
      SELECT COUNT(*) as cnt 
      FROM documents 
      WHERE type = 'sale' AND date LIKE ?
    `
      )
      .get(`${today}%`);
    const recentTransactionsCount = countRow ? countRow.cnt || 0 : 0;

    // 3. Daily Profit (estimated at 20% margin)
    const dailyProfit = dailyRevenue * 0.2;

    return {
      dailyRevenue,
      dailyProfit,
      recentTransactionsCount,
    };
  } catch (err) {
    console.error('Error calculating live ticker stats:', err);
    return { dailyRevenue: 0, dailyProfit: 0, recentTransactionsCount: 0 };
  }
}

module.exports = { getLiveTickerData };
