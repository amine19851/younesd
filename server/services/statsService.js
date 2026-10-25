const { db } = require('../db');
const { fromCents } = require('../money');
const { calculateProfit, getTodayAlgiers } = require('./profitService');

function getLiveTickerData() {
  try {
    const today = getTodayAlgiers();
    const stats = calculateProfit({ from: today, to: today, db });

    // Financial invariant contract (M4 audit): computes in integer cents (amountCents / totalCents)
    // and converts at system boundary via fromCents
    const dailyRevenueCents = Math.round(stats.revenue * 100);
    const dailyProfitCents = Math.round(stats.grossProfit * 100);

    return {
      dailyRevenue: fromCents(dailyRevenueCents),
      dailyProfit: fromCents(dailyProfitCents),
      grossProfit: stats.grossProfit,
      netProfit: stats.netProfit,
      margin: stats.margin,
      marginPercent: stats.marginPercent,
      expenses: stats.expenses,
      linesWithoutCost: stats.linesWithoutCost,
      recentTransactionsCount: stats.salesCount,
    };
  } catch (err) {
    console.error('Error calculating live ticker stats:', err);
    return {
      dailyRevenue: 0,
      dailyProfit: 0,
      grossProfit: 0,
      netProfit: 0,
      margin: 0,
      marginPercent: 0,
      expenses: 0,
      linesWithoutCost: 0,
      recentTransactionsCount: 0,
    };
  }
}

module.exports = { getLiveTickerData };
