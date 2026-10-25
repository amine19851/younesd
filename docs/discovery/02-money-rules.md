# Money Rules & Financial Invariants (DISCOVERY-1)

## 1. Formulas as Implemented in Code

### 1.1 Price Selection

- **Catalog Lookup Hierarchy:** [server/services/posService.js:279-290](file:///d:/SuperPOS_home/server/services/posService.js#L279-L290)
  1. **Base Price:** `prod.sellPriceCents` (Retail).
  2. **Semi-Wholesale:** If `item.isSemiWholesale === true` OR `customerCategory === 'شبه جملة'`, and `prod.semiWholesalePriceCents > 0`, price becomes `prod.semiWholesalePriceCents`.
  3. **Wholesale:** If `item.isWholesale === true` OR `customerCategory === 'تاجر جملة'`, and `prod.wholesalePriceCents > 0`, price becomes `prod.wholesalePriceCents`.
  4. **Custom Price Override:** If `item.priceCents` / `item.price` is provided by the client, it overrides all catalog prices.
  5. **Price Below Cost Guard:** [posService.js:294-305](file:///d:/SuperPOS_home/server/services/posService.js#L294-L305)
     ```javascript
     if (customCents < lineBuyCents) {
       throw new AppError('PRICE_BELOW_COST', 400);
     }
     ```
     Selling a line below its direct catalog buy cost (`buyPriceCents`) is blocked with HTTP 400.
  6. **Zero-Cost Products:** If `prod.buyPriceCents === 0`, `lineBuyCents = 0`. Selling at 0 DA or any non-negative price is permitted without triggering `PRICE_BELOW_COST`.

### 1.2 Discounts & Price Reductions

- **Cart/Order-Level Discount:** [server/services/posService.js:374-386](file:///d:/SuperPOS_home/server/services/posService.js#L374-L386)
  - Extracted as `globalDiscountCents` from payload.
  - Invariant: `0 <= discountCents <= subtotalCents`. If `discountCents < 0` $\rightarrow$ `NEGATIVE_DISCOUNT`; if `discountCents > subtotalCents` $\rightarrow$ `DISCOUNT_EXCEEDS_SUBTOTAL`.
  - **Who may apply:** Any authenticated client calling `POST /api/pos/sale` (no cashier vs admin permission guard on discounts).
  - **Discount Below COGS:** [posService.js:398, 527](file:///d:/SuperPOS_home/server/services/posService.js#L398)
    If `settledTotalCents < totalCOGSCents`, the sale is **not blocked**; an audit log entry tagged `BELOW_COGS` is recorded.
- **Line Discount Allocation:** [server/discountAllocation.js:14](file:///d:/SuperPOS_home/server/discountAllocation.js#L14)
  Discounts are allocated proportionally across lines:
  $\text{lineDiscount}_i = \text{round}\left(\frac{\text{lineSubtotal}_i \times \text{totalDiscount}}{\text{cartSubtotal}}\right)$
  Remainder cents are distributed to the largest line, ensuring exact equality: $\sum \text{lineDiscount}_i = \text{totalDiscount}$.

### 1.3 Taxes & VAT

- **Status:** **DORMANT / NOT APPLIED**.
- `taxPercent` is not imported or referenced in `posService.js` or `checkoutLogic.js`. All POS checkouts compute tax as 0 DA. No VAT is added to cart totals.

### 1.4 Algerian DZD Settlement Rounding

- **Module:** [server/settlementRounding.js:70-120](file:///d:/SuperPOS_home/server/settlementRounding.js#L70-L120)
  1. **Whole Dinars Invariant:** Any total that is already a whole number of dinars (`cents % 100 === 0`) is **never rounded**. A sale of 59 DA remains exactly 59 DA.
  2. **Fractional Centimes Rounding (Scale Items):** If a total carries sub-dinar centimes (originating from weighed scale goods `kg * price/kg`), it is rounded to the nearest 5 DA (500 cents), half away from zero.
     Example: $1,143.25\text{ DA} \rightarrow 1,145.00\text{ DA}$ ($+1.75\text{ DA}$ adjustment).
  3. **Refund Rounding:** In [settlementRounding.js:122](file:///d:/SuperPOS_home/server/settlementRounding.js#L122), `ceilToDinarCents(cents)` rounds refund amounts up to the nearest whole dinar (`Math.ceil(cents / 100) * 100`) to ensure cashiers never owe fractional centimes to customers.

### 1.5 Credit Markup

- **Current Behavior:** [server/checkoutLogic.js:22-28](file:///d:/SuperPOS_home/server/checkoutLogic.js#L22-L28)
  When `hasCustomer = true` and `paymentMethod = 'credit'` and `creditMarkupPct > 0`:
  $\text{markupAmount} = \text{mulCents}(\text{cartTotal}, \text{creditMarkupPct} / 100)$
  $\text{effectiveTotal} = \text{cartTotal} + \text{markupAmount}$
- **Payload Trust Vulnerability:** In [server/services/posService.js:37](file:///d:/SuperPOS_home/server/services/posService.js#L37), `creditMarkupPct` is read directly from `req.body.creditMarkupPct`. The server does NOT fetch the store setting from SQLite, allowing any client to send `0` to bypass the markup.

### 1.6 Payment Methods & Debt / Credit Application

- **Handled by:** [server/checkoutLogic.js:30-140](file:///d:/SuperPOS_home/server/checkoutLogic.js#L30-L140)
  - **Cash without customer:** If `amountPaid < total`, throws `UNDERPAID_ANONYMOUS`. If `amountPaid >= total`, `changeDue = amountPaid - total`.
  - **Cash with customer:** If `amountPaid < total`, difference automatically becomes `newDebtFromSale`. If `amountPaid > total`, `changeDue = amountPaid - total`.
  - **Credit with customer:**
    - If `amountPaid < effectiveTotal`, customer's existing `creditBalance` is consumed first:
      $\text{usedCredit} = \min(\text{creditBalance}, \text{unpaid})$.
    - Any remaining balance becomes `newDebtFromSale`: $\text{finalDebt} = \text{currentDebt} + \text{newDebtFromSale}$.
    - If `amountPaid > effectiveTotal`, the surplus is credited to the customer: $\text{surplusToCredit} = \text{amountPaid} - \text{effectiveTotal}$.
  - **Split Payment:** Card portion must not exceed total (`cardPaid <= total`). Remainder paid in cash or credit.

### 1.7 Returns & Refunds

- **Endpoint:** `POST /api/pos/returns` [server/routes/posRoutes.js:270](file:///d:/SuperPOS_home/server/routes/posRoutes.js#L270)
  - **24-Hour Expiry Window:** Checked strictly at [posRoutes.js:315](file:///d:/SuperPOS_home/server/routes/posRoutes.js#L315) (`now - saleDate > 24h` $\rightarrow$ `RETURN_PERIOD_EXPIRED`).
  - **Credit Return Enforcement:** If the original sale was on credit and the customer still has outstanding debt, cash refund is **blocked**; the refund is forced to reduce customer debt [posRoutes.js:335-342](file:///d:/SuperPOS_home/server/routes/posRoutes.js#L335-L342).
  - **Stock Restock:** Returned items increment `products.shopStock` and record a `'Sales Return'` entry in `stock_ledger` [posRoutes.js:460-470](file:///d:/SuperPOS_home/server/routes/posRoutes.js#L460-L470).
  - **COGS Reversal:** Proportional COGS is credited back to `Inventory` and debited from `COGS` account in the general ledger [posRoutes.js:538-555](file:///d:/SuperPOS_home/server/routes/posRoutes.js#L538-L555).

### 1.8 Invoice Cancellation

- **Endpoint:** `POST /api/pos/cancel-order` [server/routes/posRoutes.js:696](file:///d:/SuperPOS_home/server/routes/posRoutes.js#L696)
  - Requires `admin` or `manager` role.
  - Document status becomes `'cancelled'`.
  - Restores stock for all cart lines.
  - Reverses customer debt or credit balance mutations.
  - Creates balanced reversal entries in `ledger` and `stock_ledger` tagged `'Sales Cancellation'`.

### 1.9 COGS Method & Purchase Updates

- **Valuation Method:** **Last Purchase Cost**.
  - In [server/routes/purchaseRoutes.js:44](file:///d:/SuperPOS_home/server/routes/purchaseRoutes.js#L44), when receiving purchases, `UPDATE products SET buyPrice=?, shopStock=? WHERE id=?` unconditionally overwrites `buyPrice` with the latest purchase unit cost.
  - Sales deduct COGS based on `prod.buyPriceCents` (Last Cost).
  - **Batches & FEFO:** Product batches are tracked in `product_batches` table [server/services/fefoService.js:1](file:///d:/SuperPOS_home/server/services/fefoService.js#L1). FEFO deduction is performed as a best-effort side effect (`deductBatchFEFO`), but general ledger COGS does not use batch-specific costs; it uses the product's catalog `buyPriceCents`.

---

## 2. Profit Discrepancy Matrix (Dashboard vs Reports vs Ledger)

| Module                      | Location                                                                                           | Formula as Implemented                                     | Agreement?                                              | Verdict          |
| :-------------------------- | :------------------------------------------------------------------------------------------------- | :--------------------------------------------------------- | :------------------------------------------------------ | :--------------- |
| **Live Ticker / Dashboard** | [server/services/statsService.js:33](file:///d:/SuperPOS_home/server/services/statsService.js#L33) | `dailyProfitCents = Math.round(dailyRevenueCents * 0.2)`   | **NO** (Fixed 20% arbitrary estimate)                   | **FICTITIOUS**   |
| **Financial Reports**       | [server/routes/reportRoutes.js:82](file:///d:/SuperPOS_home/server/routes/reportRoutes.js#L82)     | `profitCents = revenueCents - cogsCents` (Net of returns)  | **NO** (Differs from Dashboard; uses item catalog cost) | **ACTUAL**       |
| **General Ledger**          | [server/services/posService.js:585](file:///d:/SuperPOS_home/server/services/posService.js#L585)   | `Debit COGS`, `Credit Inventory` based on `totalCOGSCents` | **YES** (Matches report line COGS calculation)          | **DOUBLE-ENTRY** |

---

## 3. Worked Numeric Examples (Executed via Real Code Functions)

```json
{
  "cashSale": {
    "description": "Standard cash sale without customer, 1500 DA total, paid 2000 DA cash",
    "input": {
      "cartTotal": 150000,
      "amountPaid": 200000,
      "hasCustomer": false,
      "paymentMethod": "cash",
      "creditMarkupPct": 0
    },
    "output": {
      "effectiveTotal": 150000,
      "markupAmount": 0,
      "usedCreditBalance": 0,
      "newDebtFromSale": 0,
      "surplusToCredit": 0,
      "changeDue": 50000,
      "finalDebt": 0,
      "finalCredit": 0,
      "finalNet": 0
    }
  },
  "partialCreditSale": {
    "description": "Sale of 5000 DA with customer, 5% credit markup, paid 2000 DA cash, remainder to debt",
    "input": {
      "cartTotal": 500000,
      "amountPaid": 200000,
      "hasCustomer": true,
      "paymentMethod": "credit",
      "creditMarkupPct": 5,
      "customerDebt": 100000,
      "customerCreditBalance": 0
    },
    "output": {
      "effectiveTotal": 525000,
      "markupAmount": 25000,
      "usedCreditBalance": 0,
      "newDebtFromSale": 325000,
      "surplusToCredit": 0,
      "changeDue": 0,
      "finalDebt": 425000,
      "finalCredit": 0,
      "finalNet": -425000
    }
  },
  "returnSale": {
    "description": "Returning 1 of 2 units from original 2000 DA line (cost 700 DA/unit)",
    "input": {
      "paidLineTotalCents": 200000,
      "originalQty": 2,
      "returnedQty": 1,
      "originalLineCost": 70000
    },
    "output": {
      "refundedLineTotalCents": 100000,
      "refundedCogsCents": 35000,
      "refundMethod": "cash"
    }
  },
  "cancellation": {
    "description": "Voiding a completed 3000 DA sale invoice with 2100 DA COGS",
    "input": {
      "id": "DOC-SAL-123",
      "totalAmountCents": 300000,
      "cogsCents": 210000,
      "status": "posted"
    },
    "output": {
      "docId": "DOC-SAL-123",
      "newStatus": "cancelled",
      "reversalLedgerEntries": [
        { "account": "SalesRevenue", "debitCents": 300000, "creditCents": 0 },
        { "account": "Cash", "debitCents": 0, "creditCents": 300000 },
        { "account": "Inventory", "debitCents": 210000, "creditCents": 0 },
        { "account": "COGS", "debitCents": 0, "creditCents": 210000 }
      ],
      "stockRestored": true
    }
  },
  "discountedSale": {
    "description": "Cart subtotal 4000 DA with 500 DA order discount allocated to 2 lines (2500 DA, 1500 DA)",
    "input": {
      "subtotalCents": 400000,
      "discountCents": 50000,
      "linesCents": [250000, 150000]
    },
    "output": {
      "allocatedDiscountsCents": [31250, 18750],
      "netLinesCents": [218750, 131250],
      "settledTotalCents": 350000
    }
  },
  "weighedItem": {
    "description": "Scale barcode item: 1.345 kg @ 850 DA/kg = 1143.25 DA, rounded to 5 DA",
    "input": {
      "weightKg": 1.345,
      "pricePerKgCents": 85000,
      "rawTotalCents": 114325
    },
    "output": {
      "settledTotalCents": 114500,
      "roundingAdjustmentCents": 175,
      "rounded": true
    }
  }
}
```
