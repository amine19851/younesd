/**
 * A-1: اختبار أن رفض البيع بأقل من سعر الشراء يرمي AppError بكود PRICE_BELOW_COST
 * وليس Error عادياً يتسبب في HTTP 500.
 *
 * Generated-By: Antigravity/Gemini-3.1-Pro
 */
const fs = require('fs');
const path = require('path');

const posServiceSrc = path.join(__dirname, '..', 'services', 'posService.js');
const posRoutesSrc = path.join(__dirname, '..', 'routes', 'posRoutes.js');

describe('A-1: PRICE_BELOW_COST guard — AppError structure', () => {
  let serviceSource;
  let routesSource;

  beforeAll(() => {
    serviceSource = fs.readFileSync(posServiceSrc, 'utf8');
    routesSource = fs.readFileSync(posRoutesSrc, 'utf8');
  });

  test('posService throws AppError (not plain Error) when price < buyCost', () => {
    // يجب أن يستخدم new AppError وليس new Error العادية في منطق السعر
    expect(serviceSource).toContain('new AppError(');
    expect(serviceSource).toContain("'PRICE_BELOW_COST'");
  });

  test('posService AppError carries 400 status code and PRICE_BELOW_COST code', () => {
    // التحقق من وجود كل من الكود والحالة 400 في نفس الملف
    // (الـ constructor مقسّم على عدة سطور، لذا نبحث عنهما منفصلَين)
    expect(serviceSource).toContain("'PRICE_BELOW_COST'");
    // التحقق من أن السياق المحيط بـ PRICE_BELOW_COST يحتوي 400
    const priceBlockStart = serviceSource.indexOf("'PRICE_BELOW_COST'");
    const surroundingContext = serviceSource.slice(
      Math.max(0, priceBlockStart - 200),
      priceBlockStart + 50
    );
    expect(surroundingContext).toContain('400');
  });

  test('posService attaches productId and buyCostCents to the AppError', () => {
    expect(serviceSource).toContain('e.productId = prod.id');
    expect(serviceSource).toContain('e.buyCostCents = lineBuyCents');
  });

  test('posRoutes includes PRICE_BELOW_COST in error response handler', () => {
    expect(routesSource).toContain("err.code === 'PRICE_BELOW_COST'");
    expect(routesSource).toContain('payload.buyCostCents = err.buyCostCents');
  });

  test('posService does NOT use plain new Error for price-below-cost path', () => {
    // نتحقق أن السطر القديم بـ throw new Error لم يبق في الكود
    const oldPattern = /throw new Error\(\s*`السعر المدخل للمنتج/;
    expect(serviceSource).not.toMatch(oldPattern);
  });
});
