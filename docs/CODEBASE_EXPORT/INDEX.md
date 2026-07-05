# SuperPOS Codebase Export

## CHANGES SINCE LAST EXPORT
- new/modified files (src/core/financial/money.ts, money.test.ts, cartMath/checkoutMath/customerMath/ledgerBuilder + tests)
- src/modules/Sales/POS/index.tsx, CartPanel.tsx, HoldCartModal.tsx, posMoneyPrecision test
- src/modules/Returns/* + POS return-entry changes

## Export Files Created
- 01-core-financial.md
- 02-core-sync.md
- 03-store-shared.md
- 04-sales-pos-part1.md
- 04-sales-pos-part2.md
- 04-sales-pos-part3.md
- 05-customers-part1.md
- 05-customers-part2.md
- 06-inventory-part1.md
- 06-inventory-part2.md
- 06-inventory-part3.md
- 06-inventory-part4.md
- 07-reports.md
- 08-suppliers-part1.md
- 08-suppliers-part2.md
- 08-suppliers-part3.md
- 08-suppliers-part4.md
- 09-settings-returns-part1.md
- 09-settings-returns-part2.md
- 10-api-ai.md
- 11-server-part1.md
- 11-server-part2.md
- 11-server-part3.md
- 11-server-part4.md
- 12-app-shell-part1.md
- 12-app-shell-part2.md
- 13-treasury-assets-loans-expenses-part1.md
- 13-treasury-assets-loans-expenses-part2.md
- 15-core-foundation.md

## Repository Tree
```
SuperPOS/
├── .agents
│   └── AGENTS.md
├── .depcheckrc
├── .env
├── .env.example
├── .husky
│   ├── pre-commit
│   └── _
│       ├── applypatch-msg
│       ├── commit-msg
│       ├── h
│       ├── husky.sh
│       ├── post-applypatch
│       ├── post-checkout
│       ├── post-commit
│       ├── post-merge
│       ├── post-rewrite
│       ├── pre-applypatch
│       ├── pre-auto-gc
│       ├── pre-commit
│       ├── pre-merge-commit
│       ├── pre-push
│       ├── pre-rebase
│       └── prepare-commit-msg
├── .prettierignore
├── .prettierrc
├── audit-report
│   ├── AUDIT_REPORT.md
│   ├── findings.json
│   └── metrics.json
├── audit.cjs
├── batchA.cjs
├── batchB.cjs
├── batchC.cjs
├── capacitor.config.ts
├── CHANGES_AR.md
├── clean_audit.txt
├── coverage
│   ├── base.css
│   ├── block-navigation.js
│   ├── coverage-final.json
│   ├── index.html
│   ├── prettify.css
│   ├── prettify.js
│   ├── server
│   │   ├── checkoutGuards.js.html
│   │   ├── checkoutLogic.js.html
│   │   ├── config
│   │   │   ├── cors.js.html
│   │   │   ├── env.js.html
│   │   │   └── index.html
│   │   ├── constants.js.html
│   │   ├── db.js.html
│   │   ├── idempotency.js.html
│   │   ├── index.html
│   │   ├── index.js.html
│   │   ├── middleware
│   │   │   ├── asyncHandler.js.html
│   │   │   ├── auth.js.html
│   │   │   ├── errorHandler.js.html
│   │   │   ├── index.html
│   │   │   └── upload.js.html
│   │   ├── money.js.html
│   │   ├── routes
│   │   │   ├── aiRoutes.js.html
│   │   │   ├── authRoutes.js.html
│   │   │   ├── index.html
│   │   │   ├── inventoryRoutes.js.html
│   │   │   ├── phoneRoutes.js.html
│   │   │   ├── posRoutes.js.html
│   │   │   ├── reportRoutes.js.html
│   │   │   ├── syncRoutes.js.html
│   │   │   └── systemRoutes.js.html
│   │   ├── services
│   │   │   ├── aiService.js.html
│   │   │   ├── backupService.js.html
│   │   │   ├── idempotencyService.js.html
│   │   │   ├── imageService.js.html
│   │   │   ├── index.html
│   │   │   ├── socketService.js.html
│   │   │   └── statsService.js.html
│   │   └── utils
│   │       ├── index.html
│   │       └── stringSimilarity.js.html
│   ├── sorter.js
│   └── src
│       ├── api
│       │   ├── client.ts.html
│       │   ├── index.html
│       │   └── reports.ts.html
│       ├── core
│       │   ├── db
│       │   │   ├── index.html
│       │   │   └── salesRepository.ts.html
│       │   ├── financial
│       │   │   ├── cartMath.ts.html
│       │   │   ├── checkoutMath.ts.html
│       │   │   ├── customerMath.ts.html
│       │   │   ├── index.html
│       │   │   ├── inventoryMath.ts.html
│       │   │   ├── ledgerBuilder.ts.html
│       │   │   └── money.ts.html
│       │   └── sync
│       │       ├── index.html
│       │       └── syncEngine.ts.html
│       ├── db
│       │   ├── database.ts.html
│       │   ├── index.html
│       │   └── outbox.ts.html
│       ├── features
│       │   └── inventory
│       │       └── logic
│       │           ├── calcAdjustment.ts.html
│       │           ├── index.html
│       │           └── lowStock.ts.html
│       ├── hooks
│       │   ├── index.html
│       │   └── useReport.ts.html
│       ├── lib
│       │   ├── index.html
│       │   └── uuid.ts.html
│       ├── modules
│       │   ├── Purchases
│       │   │   └── Suppliers
│       │   │       └── utils
│       │   │           ├── index.html
│       │   │           ├── supplierLedger.ts.html
│       │   │           └── supplierMigration.ts.html
│       │   └── Reports
│       │       ├── components
│       │       │   ├── index.html
│       │       │   └── ReportFilterBar.tsx.html
│       │       ├── index.html
│       │       └── index.tsx.html
│       ├── schemas
│       │   ├── index.html
│       │   ├── reports.ts.html
│       │   └── zodSchemas.ts.html
│       ├── shared
│       │   ├── components
│       │   │   └── ui
│       │   │       ├── Button.tsx.html
│       │   │       ├── Card.tsx.html
│       │   │       └── index.html
│       │   └── utils
│       │       ├── format.ts.html
│       │       ├── index.html
│       │       └── logger.ts.html
│       └── utils
│           ├── diagnostics.ts.html
│           └── index.html
├── docs
│   └── CODE_AUDIT.md
├── e2e
│   ├── fixtures.ts
│   └── sell-path.spec.ts
├── electron-main.cjs
├── eslint.config.js
├── export_codebase.cjs
├── fixAiRoutes.cjs
├── fixImports.cjs
├── fixRoutes.cjs
├── fix_remaining_lint.cjs
├── fix_ts.cjs
├── index.html
├── knip.json
├── lint-clean.json
├── lint-results.json
├── lint.txt
├── money_audit.txt
├── money_audit_filtered.txt
├── package.json
├── parsed_audit.txt
├── parse_lint.cjs
├── playwright-report
│   └── index.html
├── playwright.config.ts
├── postcss.config.js
├── preload.js
├── project_handoff.md
├── PROJECT_REFERENCE
│   ├── 00_OVERVIEW.md
│   ├── 01_ARCHITECTURE.md
│   ├── 02_FOLDER_STRUCTURE.md
│   ├── 03_BACKEND_API.md
│   ├── 04_DATABASE_SCHEMA.md
│   ├── 05_FRONTEND_DESKTOP.md
│   ├── 06_FRONTEND_MOBILE.md
│   ├── 07_AI_AGENTS.md
│   ├── 08_ENV_AND_CONFIG.md
│   ├── 09_KNOWN_ISSUES.md
│   └── 10_GLOSSARY.md
├── public
│   └── imported_suppliers.json
├── README.md
├── refactor_suppliers.cjs
├── refactor_suppliers2.cjs
├── replace_any.cjs
├── scratch
│   ├── fix_lint.cjs
│   ├── patch_app.cjs
│   ├── test_checkout_auth.cjs
│   ├── test_checkout_auth.js
│   └── test_diagnostics.cjs
├── scratch_tree.cjs
├── scripts
│   └── superpos-audit.mjs
├── server
│   ├── .env
│   ├── .env.example
│   ├── backups
│   │   ├── superpos-2026-07-03-160629.db
│   │   ├── superpos-2026-07-03-162201.db
│   │   ├── superpos-2026-07-03-162202.db
│   │   ├── superpos-2026-07-03-163625.db
│   │   ├── superpos-2026-07-03-163937.db
│   │   ├── superpos-2026-07-03-163945.db
│   │   ├── superpos-2026-07-03-171206.db
│   │   ├── superpos-2026-07-03-171356.db
│   │   ├── superpos-2026-07-03-171652.db
│   │   ├── superpos-2026-07-03-172337.db
│   │   ├── superpos-2026-07-03-172338.db
│   │   ├── superpos-2026-07-03-172722.db
│   │   ├── superpos-2026-07-03-172731.db
│   │   ├── superpos-2026-07-03-173310.db
│   │   ├── superpos-2026-07-03-173311.db
│   │   ├── superpos-2026-07-03-173342.db
│   │   ├── superpos-2026-07-03-184642.db
│   │   ├── superpos-2026-07-03-194326.db
│   │   ├── superpos-2026-07-03-194334.db
│   │   ├── superpos-2026-07-03-194525.db
│   │   ├── superpos-2026-07-03-195440.db
│   │   ├── superpos-2026-07-03-213709.db
│   │   ├── superpos-2026-07-03-213713.db
│   │   ├── superpos-2026-07-03-214013.db
│   │   ├── superpos-2026-07-03-214021.db
│   │   ├── superpos-2026-07-03-223255.db
│   │   ├── superpos-2026-07-03-225320.db
│   │   └── superpos-2026-07-03-231644.db
│   ├── checkoutGuards.js
│   ├── checkoutGuards.test.js
│   ├── checkoutLogic.js
│   ├── checkoutLogic.test.js
│   ├── config
│   │   ├── cors.js
│   │   └── env.js
│   ├── constants.js
│   ├── db.d.ts
│   ├── db.js
│   ├── dedupeProducts.js
│   ├── idempotency.js
│   ├── index.js
│   ├── index_head.js
│   ├── logs
│   ├── middleware
│   │   ├── asyncHandler.js
│   │   ├── auth.js
│   │   ├── errorHandler.js
│   │   ├── requireRole.js
│   │   └── upload.js
│   ├── money.js
│   ├── package.json
│   ├── routes
│   │   ├── aiRoutes.js
│   │   ├── authRoutes.js
│   │   ├── inventoryRoutes.js
│   │   ├── phoneRoutes.js
│   │   ├── posRoutes.js
│   │   ├── reportRoutes.js
│   │   ├── syncRoutes.js
│   │   └── systemRoutes.js
│   ├── scripts
│   │   └── restore.mjs
│   ├── seed.js
│   ├── seed_after_start.cjs
│   ├── services
│   │   ├── aiService.js
│   │   ├── backupService.d.ts
│   │   ├── backupService.js
│   │   ├── idempotencyService.js
│   │   ├── imageService.js
│   │   ├── socketService.js
│   │   └── statsService.js
│   ├── setup_test_db.cjs
│   ├── test_checkout.js
│   ├── utils
│   │   └── stringSimilarity.js
│   └── __tests__
│       └── backup.test.js
├── src
│   ├── ai
│   │   ├── agents
│   │   │   ├── AssistantAgent.ts
│   │   │   ├── RestockAgent.ts
│   │   │   └── SalesAgent.ts
│   │   ├── components
│   │   │   └── ChatWidget.tsx
│   │   └── providers
│   │       └── GeminiProvider.ts
│   ├── api
│   │   ├── client.ts
│   │   └── reports.ts
│   ├── App.css
│   ├── App.tsx
│   ├── assets
│   ├── components
│   │   ├── ChangePasswordScreen.tsx
│   │   ├── CrashScreen.tsx
│   │   ├── CustomerDisplay.tsx
│   │   ├── Dashboard.tsx
│   │   ├── ErrorBoundary.tsx
│   │   ├── Layout.tsx
│   │   ├── Login.tsx
│   │   └── SystemDiagnostic.tsx
│   ├── config
│   │   └── mobileUrl.ts
│   ├── core
│   │   ├── auth
│   │   │   ├── migratePasswords.ts
│   │   │   └── password.ts
│   │   ├── db
│   │   │   ├── repository.ts
│   │   │   ├── reset.ts
│   │   │   └── salesRepository.ts
│   │   ├── errors
│   │   │   ├── AppError.ts
│   │   │   └── ErrorBoundary.tsx
│   │   ├── financial
│   │   │   ├── cartMath.ts
│   │   │   ├── checkoutMath.test.ts
│   │   │   ├── checkoutMath.ts
│   │   │   ├── customerMath.ts
│   │   │   ├── inventoryMath.ts
│   │   │   ├── ledgerBuilder.test.ts
│   │   │   ├── ledgerBuilder.ts
│   │   │   ├── money.ts
│   │   │   └── __tests__
│   │   │       ├── cartMath.test.ts
│   │   │       ├── customerMath.test.ts
│   │   │       ├── inventoryMath.test.ts
│   │   │       └── money.test.ts
│   │   └── sync
│   │       └── syncEngine.ts
│   ├── data
│   │   ├── customersData.ts
│   │   ├── ledgerTypes.ts
│   │   ├── mockData.ts
│   │   ├── procurementTypes.ts
│   │   └── translations.ts
│   ├── db
│   │   ├── database.ts
│   │   ├── migration.ts
│   │   ├── outbox.ts
│   │   └── __tests__
│   │       └── outbox.test.ts
│   ├── features
│   │   └── inventory
│   │       ├── api
│   │       │   └── inventoryApi.ts
│   │       ├── components
│   │       │   ├── CountTable.tsx
│   │       │   ├── InventorySessionsList.tsx
│   │       │   ├── LowStockReport.tsx
│   │       │   ├── NewSessionHeader.tsx
│   │       │   ├── ProductPicker.tsx
│   │       │   ├── SessionDetailModal.tsx
│   │       │   └── SubmitProgress.tsx
│   │       ├── logic
│   │       │   ├── calcAdjustment.ts
│   │       │   ├── lowStock.ts
│   │       │   └── __tests__
│   │       │       ├── calcAdjustment.test.ts
│   │       │       └── lowStock.test.ts
│   │       ├── pages
│   │       │   ├── InventoryReportsPage.tsx
│   │       │   └── NewInventorySessionPage.tsx
│   │       ├── store
│   │       │   ├── useInventoryReportsStore.ts
│   │       │   └── useNewSessionStore.ts
│   │       └── types.ts
│   ├── hooks
│   │   ├── useBarcodeScanner.ts
│   │   ├── usePersistedState.ts
│   │   ├── useRealtimeSync.ts
│   │   ├── useReport.ts
│   │   ├── useServerConnection.ts
│   │   └── __tests__
│   │       └── useReport.test.tsx
│   ├── index.css
│   ├── lib
│   │   └── uuid.ts
│   ├── main.tsx
│   ├── modules
│   │   ├── Assets
│   │   │   └── index.tsx
│   │   ├── Expenses
│   │   │   └── index.tsx
│   │   ├── Inventory
│   │   │   ├── components
│   │   │   │   ├── AIReorder.tsx
│   │   │   │   ├── BatchManager.tsx
│   │   │   │   ├── InventoryToolsModal.tsx
│   │   │   │   ├── ProductForm.tsx
│   │   │   │   ├── ProductList.tsx
│   │   │   │   ├── StockOperations.tsx
│   │   │   │   └── tools
│   │   │   │       ├── BulkCategorizeTab.tsx
│   │   │   │       ├── DataDoctorTab.tsx
│   │   │   │       └── SmartMergeModal.tsx
│   │   │   ├── hooks
│   │   │   │   └── useInventory.ts
│   │   │   ├── index.tsx
│   │   │   └── __tests__
│   │   │       └── serverInventoryAdjustAPI.test.ts
│   │   ├── Loans
│   │   │   └── index.tsx
│   │   ├── Purchases
│   │   │   └── Suppliers
│   │   │       ├── components
│   │   │       │   ├── OCR
│   │   │       │   │   ├── OCRExtractionTable.tsx
│   │   │       │   │   ├── OCRMetadataPanel.tsx
│   │   │       │   │   ├── OCRQueueSidebar.tsx
│   │   │       │   │   └── OCRViewer.tsx
│   │   │       │   ├── SupplierFormModal.tsx
│   │   │       │   ├── SupplierProfile.tsx
│   │   │       │   └── SupplierStatement.tsx
│   │   │       ├── hooks
│   │   │       │   ├── useMigrateSupplierRefs.ts
│   │   │       │   ├── useOCRInvoices.ts
│   │   │       │   └── useSeedSuppliersDev.ts
│   │   │       ├── index.tsx
│   │   │       ├── mockData.ts
│   │   │       ├── OCRInvoicesTab.tsx
│   │   │       ├── PurchaseOrdersTab.tsx
│   │   │       ├── SupplierGrid.tsx
│   │   │       ├── SupplierKPIs.tsx
│   │   │       ├── SupplierKPIStrip.tsx
│   │   │       ├── SupplierSmartTable.tsx
│   │   │       ├── utils
│   │   │       │   ├── ocrParser.ts
│   │   │       │   ├── supplierLedger.ts
│   │   │       │   └── supplierMigration.ts
│   │   │       └── __tests__
│   │   │           ├── migration.test.ts
│   │   │           └── supplierAging.test.ts
│   │   ├── Reports
│   │   │   ├── components
│   │   │   │   ├── InvoiceDetailsModal.tsx
│   │   │   │   └── ReportFilterBar.tsx
│   │   │   ├── index.tsx
│   │   │   ├── utils
│   │   │   │   └── reportUtils.ts
│   │   │   └── __tests__
│   │   │       └── ReportsPage.test.tsx
│   │   ├── Returns
│   │   │   ├── components
│   │   │   │   ├── ReturnResultView.tsx
│   │   │   │   └── ReturnsScreen.tsx
│   │   │   ├── hooks
│   │   │   │   └── useReturn.ts
│   │   │   └── types.ts
│   │   ├── Sales
│   │   │   ├── Customers
│   │   │   │   ├── components
│   │   │   │   │   ├── CustomerFormModal.tsx
│   │   │   │   │   ├── CustomerLedger.tsx
│   │   │   │   │   ├── CustomerProfile.tsx
│   │   │   │   │   ├── CustomersList.tsx
│   │   │   │   │   ├── DebtKPICards.tsx
│   │   │   │   │   └── QuickPaymentModal.tsx
│   │   │   │   ├── index.tsx
│   │   │   │   └── __tests__
│   │   │   │       └── customerPaymentMath.test.ts
│   │   │   └── POS
│   │   │       ├── components
│   │   │       │   ├── CartPanel.tsx
│   │   │       │   ├── CashFlowModal.tsx
│   │   │       │   ├── CheckoutModal.tsx
│   │   │       │   ├── CustomerSelectModal.tsx
│   │   │       │   ├── HoldCartModal.tsx
│   │   │       │   ├── ProductGrid.tsx
│   │   │       │   └── QuickEditProductModal.tsx
│   │   │       ├── hooks
│   │   │       │   └── useCartLogic.ts
│   │   │       ├── index.tsx
│   │   │       └── __tests__
│   │   │           ├── atomicSale.test.ts
│   │   │           ├── posMoneyPrecision.test.ts
│   │   │           └── serverCheckoutAPI.test.ts
│   │   ├── Settings
│   │   │   ├── components
│   │   │   │   ├── DiagnosticsScreen.tsx
│   │   │   │   ├── FactoryResetModal.tsx
│   │   │   │   └── UsersTab.tsx
│   │   │   ├── index.tsx
│   │   │   └── __tests__
│   │   │       ├── backupRestore.test.ts
│   │   │       └── temp_backup_test_dir
│   │   └── Treasury
│   │       └── index.tsx
│   ├── schemas
│   │   ├── reports.ts
│   │   ├── zodSchemas.ts
│   │   └── __tests__
│   │       └── reports.test.ts
│   ├── shared
│   │   ├── components
│   │   │   ├── Modal.tsx
│   │   │   ├── modals
│   │   │   │   └── NumpadModal.tsx
│   │   │   └── ui
│   │   │       ├── Badge.tsx
│   │   │       ├── Button.tsx
│   │   │       ├── Card.tsx
│   │   │       └── IconButton.tsx
│   │   ├── types
│   │   │   └── index.ts
│   │   └── utils
│   │       ├── format.ts
│   │       ├── logger.ts
│   │       ├── parseProduct.ts
│   │       └── __tests__
│   │           └── format.test.ts
│   ├── store
│   │   ├── auth.ts
│   │   └── useStore.ts
│   └── utils
│       ├── audioUtils.ts
│       ├── diagnostics.ts
│       ├── soundFeedback.ts
│       └── supplierUtils.ts
├── tailwind.config.js
├── temp_lowstock.txt
├── test-results
│   └── .last-run.json
├── test_db
├── tsconfig.app.json
├── tsconfig.json
├── tsconfig.node.json
└── vite.config.ts

```

## File Table
| File Path | Language | Line Count | Module Group |
| --- | --- | --- | --- |
| capacitor.config.ts | typescript | 21 | 12-app-shell |
| electron-main.cjs | javascript | 104 | 12-app-shell |
| package.json | json | 98 | 12-app-shell |
| preload.js | javascript | 29 | 12-app-shell |
| server/checkoutLogic.js | javascript | 255 | 11-server |
| server/db.js | javascript | 259 | 11-server |
| server/idempotency.js | javascript | 18 | 11-server |
| server/index.js | javascript | 315 | 11-server |
| server/routes/aiRoutes.js | javascript | 1040 | 11-server |
| server/routes/authRoutes.js | javascript | 91 | 11-server |
| server/routes/inventoryRoutes.js | javascript | 1152 | 11-server |
| server/routes/phoneRoutes.js | javascript | 188 | 11-server |
| server/routes/posRoutes.js | javascript | 622 | 11-server |
| server/routes/reportRoutes.js | javascript | 171 | 11-server |
| server/routes/syncRoutes.js | javascript | 29 | 11-server |
| server/routes/systemRoutes.js | javascript | 434 | 11-server |
| server/seed.js | javascript | 73 | 11-server |
| src/App.css | css | 183 | 12-app-shell |
| src/App.tsx | typescript | 415 | 12-app-shell |
| src/ai/agents/AssistantAgent.ts | typescript | 43 | 10-api-ai |
| src/ai/agents/RestockAgent.ts | typescript | 179 | 10-api-ai |
| src/ai/agents/SalesAgent.ts | typescript | 126 | 10-api-ai |
| src/ai/components/ChatWidget.tsx | typescript | 115 | 10-api-ai |
| src/ai/providers/GeminiProvider.ts | typescript | 88 | 10-api-ai |
| src/api/client.ts | typescript | 231 | 10-api-ai |
| src/api/reports.ts | typescript | 30 | 10-api-ai |
| src/core/auth/migratePasswords.ts | typescript | 40 | 15-core-foundation |
| src/core/auth/password.ts | typescript | 27 | 15-core-foundation |
| src/core/db/repository.ts | typescript | 52 | 15-core-foundation |
| src/core/db/reset.ts | typescript | 50 | 15-core-foundation |
| src/core/db/salesRepository.ts | typescript | 36 | 15-core-foundation |
| src/core/errors/AppError.ts | typescript | 47 | 15-core-foundation |
| src/core/errors/ErrorBoundary.tsx | typescript | 72 | 15-core-foundation |
| src/core/financial/__tests__/cartMath.test.ts | typescript | 147 | 01-core-financial |
| src/core/financial/__tests__/customerMath.test.ts | typescript | 88 | 01-core-financial |
| src/core/financial/__tests__/inventoryMath.test.ts | typescript | 38 | 01-core-financial |
| src/core/financial/__tests__/money.test.ts | typescript | 71 | 01-core-financial |
| src/core/financial/cartMath.ts | typescript | 84 | 01-core-financial |
| src/core/financial/checkoutMath.test.ts | typescript | 102 | 01-core-financial |
| src/core/financial/checkoutMath.ts | typescript | 138 | 01-core-financial |
| src/core/financial/customerMath.ts | typescript | 37 | 01-core-financial |
| src/core/financial/inventoryMath.ts | typescript | 20 | 01-core-financial |
| src/core/financial/ledgerBuilder.test.ts | typescript | 98 | 01-core-financial |
| src/core/financial/ledgerBuilder.ts | typescript | 160 | 01-core-financial |
| src/core/financial/money.ts | typescript | 104 | 01-core-financial |
| src/core/sync/syncEngine.ts | typescript | 120 | 02-core-sync |
| src/data/translations.ts | typescript | 776 | 12-app-shell |
| src/db/__tests__/outbox.test.ts | typescript | 205 | 15-core-foundation |
| src/db/database.ts | typescript | 82 | 15-core-foundation |
| src/db/migration.ts | typescript | 55 | 15-core-foundation |
| src/db/outbox.ts | typescript | 146 | 15-core-foundation |
| src/main.tsx | typescript | 17 | 12-app-shell |
| src/modules/Assets/index.tsx | typescript | 433 | 13-treasury-assets-loans-expenses |
| src/modules/Expenses/index.tsx | typescript | 543 | 13-treasury-assets-loans-expenses |
| src/modules/Inventory/__tests__/serverInventoryAdjustAPI.test.ts | typescript | 119 | 06-inventory |
| src/modules/Inventory/components/AIReorder.tsx | typescript | 188 | 06-inventory |
| src/modules/Inventory/components/BatchManager.tsx | typescript | 142 | 06-inventory |
| src/modules/Inventory/components/InventoryToolsModal.tsx | typescript | 88 | 06-inventory |
| src/modules/Inventory/components/ProductForm.tsx | typescript | 592 | 06-inventory |
| src/modules/Inventory/components/ProductList.tsx | typescript | 412 | 06-inventory |
| src/modules/Inventory/components/StockOperations.tsx | typescript | 812 | 06-inventory |
| src/modules/Inventory/components/tools/BulkCategorizeTab.tsx | typescript | 195 | 06-inventory |
| src/modules/Inventory/components/tools/DataDoctorTab.tsx | typescript | 722 | 06-inventory |
| src/modules/Inventory/components/tools/SmartMergeModal.tsx | typescript | 200 | 06-inventory |
| src/modules/Inventory/hooks/useInventory.ts | typescript | 324 | 06-inventory |
| src/modules/Inventory/index.tsx | typescript | 276 | 06-inventory |
| src/modules/Loans/index.tsx | typescript | 459 | 13-treasury-assets-loans-expenses |
| src/modules/Purchases/Suppliers/OCRInvoicesTab.tsx | typescript | 414 | 08-suppliers |
| src/modules/Purchases/Suppliers/PurchaseOrdersTab.tsx | typescript | 479 | 08-suppliers |
| src/modules/Purchases/Suppliers/SupplierGrid.tsx | typescript | 332 | 08-suppliers |
| src/modules/Purchases/Suppliers/SupplierKPIStrip.tsx | typescript | 182 | 08-suppliers |
| src/modules/Purchases/Suppliers/SupplierKPIs.tsx | typescript | 151 | 08-suppliers |
| src/modules/Purchases/Suppliers/SupplierSmartTable.tsx | typescript | 559 | 08-suppliers |
| src/modules/Purchases/Suppliers/__tests__/migration.test.ts | typescript | 62 | 08-suppliers |
| src/modules/Purchases/Suppliers/__tests__/supplierAging.test.ts | typescript | 76 | 08-suppliers |
| src/modules/Purchases/Suppliers/components/OCR/OCRExtractionTable.tsx | typescript | 441 | 08-suppliers |
| src/modules/Purchases/Suppliers/components/OCR/OCRMetadataPanel.tsx | typescript | 132 | 08-suppliers |
| src/modules/Purchases/Suppliers/components/OCR/OCRQueueSidebar.tsx | typescript | 116 | 08-suppliers |
| src/modules/Purchases/Suppliers/components/OCR/OCRViewer.tsx | typescript | 135 | 08-suppliers |
| src/modules/Purchases/Suppliers/components/SupplierFormModal.tsx | typescript | 237 | 08-suppliers |
| src/modules/Purchases/Suppliers/components/SupplierProfile.tsx | typescript | 170 | 08-suppliers |
| src/modules/Purchases/Suppliers/components/SupplierStatement.tsx | typescript | 119 | 08-suppliers |
| src/modules/Purchases/Suppliers/hooks/useMigrateSupplierRefs.ts | typescript | 39 | 08-suppliers |
| src/modules/Purchases/Suppliers/hooks/useOCRInvoices.ts | typescript | 364 | 08-suppliers |
| src/modules/Purchases/Suppliers/hooks/useSeedSuppliersDev.ts | typescript | 22 | 08-suppliers |
| src/modules/Purchases/Suppliers/index.tsx | typescript | 445 | 08-suppliers |
| src/modules/Purchases/Suppliers/mockData.ts | typescript | 277 | 08-suppliers |
| src/modules/Purchases/Suppliers/utils/ocrParser.ts | typescript | 321 | 08-suppliers |
| src/modules/Purchases/Suppliers/utils/supplierLedger.ts | typescript | 264 | 08-suppliers |
| src/modules/Purchases/Suppliers/utils/supplierMigration.ts | typescript | 49 | 08-suppliers |
| src/modules/Reports/__tests__/ReportsPage.test.tsx | typescript | 78 | 07-reports |
| src/modules/Reports/components/InvoiceDetailsModal.tsx | typescript | 202 | 07-reports |
| src/modules/Reports/components/ReportFilterBar.tsx | typescript | 100 | 07-reports |
| src/modules/Reports/index.tsx | typescript | 322 | 07-reports |
| src/modules/Reports/utils/reportUtils.ts | typescript | 39 | 07-reports |
| src/modules/Returns/components/ReturnResultView.tsx | typescript | 107 | 09-settings-returns |
| src/modules/Returns/components/ReturnsScreen.tsx | typescript | 176 | 09-settings-returns |
| src/modules/Returns/hooks/useReturn.ts | typescript | 153 | 09-settings-returns |
| src/modules/Returns/types.ts | typescript | 36 | 09-settings-returns |
| src/modules/Sales/Customers/__tests__/customerPaymentMath.test.ts | typescript | 21 | 05-customers |
| src/modules/Sales/Customers/components/CustomerFormModal.tsx | typescript | 205 | 05-customers |
| src/modules/Sales/Customers/components/CustomerLedger.tsx | typescript | 157 | 05-customers |
| src/modules/Sales/Customers/components/CustomerProfile.tsx | typescript | 499 | 05-customers |
| src/modules/Sales/Customers/components/CustomersList.tsx | typescript | 452 | 05-customers |
| src/modules/Sales/Customers/components/DebtKPICards.tsx | typescript | 128 | 05-customers |
| src/modules/Sales/Customers/components/QuickPaymentModal.tsx | typescript | 245 | 05-customers |
| src/modules/Sales/Customers/index.tsx | typescript | 267 | 05-customers |
| src/modules/Sales/POS/__tests__/atomicSale.test.ts | typescript | 106 | 04-sales-pos |
| src/modules/Sales/POS/__tests__/posMoneyPrecision.test.ts | typescript | 90 | 04-sales-pos |
| src/modules/Sales/POS/__tests__/serverCheckoutAPI.test.ts | typescript | 311 | 04-sales-pos |
| src/modules/Sales/POS/components/CartPanel.tsx | typescript | 565 | 04-sales-pos |
| src/modules/Sales/POS/components/CashFlowModal.tsx | typescript | 179 | 04-sales-pos |
| src/modules/Sales/POS/components/CheckoutModal.tsx | typescript | 523 | 04-sales-pos |
| src/modules/Sales/POS/components/CustomerSelectModal.tsx | typescript | 246 | 04-sales-pos |
| src/modules/Sales/POS/components/HoldCartModal.tsx | typescript | 120 | 04-sales-pos |
| src/modules/Sales/POS/components/ProductGrid.tsx | typescript | 561 | 04-sales-pos |
| src/modules/Sales/POS/components/QuickEditProductModal.tsx | typescript | 232 | 04-sales-pos |
| src/modules/Sales/POS/hooks/useCartLogic.ts | typescript | 176 | 04-sales-pos |
| src/modules/Sales/POS/index.tsx | typescript | 831 | 04-sales-pos |
| src/modules/Settings/__tests__/backupRestore.test.ts | typescript | 123 | 09-settings-returns |
| src/modules/Settings/components/DiagnosticsScreen.tsx | typescript | 138 | 09-settings-returns |
| src/modules/Settings/components/FactoryResetModal.tsx | typescript | 129 | 09-settings-returns |
| src/modules/Settings/components/UsersTab.tsx | typescript | 242 | 09-settings-returns |
| src/modules/Settings/index.tsx | typescript | 596 | 09-settings-returns |
| src/modules/Treasury/index.tsx | typescript | 251 | 13-treasury-assets-loans-expenses |
| src/shared/components/Modal.tsx | typescript | 75 | 03-store-shared |
| src/shared/components/modals/NumpadModal.tsx | typescript | 116 | 03-store-shared |
| src/shared/components/ui/Badge.tsx | typescript | 49 | 03-store-shared |
| src/shared/components/ui/Button.tsx | typescript | 50 | 03-store-shared |
| src/shared/components/ui/Card.tsx | typescript | 44 | 03-store-shared |
| src/shared/components/ui/IconButton.tsx | typescript | 59 | 03-store-shared |
| src/shared/types/index.ts | typescript | 142 | 03-store-shared |
| src/shared/utils/__tests__/format.test.ts | typescript | 26 | 03-store-shared |
| src/shared/utils/format.ts | typescript | 20 | 03-store-shared |
| src/shared/utils/logger.ts | typescript | 37 | 03-store-shared |
| src/shared/utils/parseProduct.ts | typescript | 67 | 03-store-shared |
| src/store/auth.ts | typescript | 57 | 03-store-shared |
| src/store/useStore.ts | typescript | 441 | 03-store-shared |
| src/utils/audioUtils.ts | typescript | 87 | 15-core-foundation |
| src/utils/diagnostics.ts | typescript | 49 | 15-core-foundation |
| src/utils/soundFeedback.ts | typescript | 33 | 15-core-foundation |
| src/utils/supplierUtils.ts | typescript | 152 | 15-core-foundation |
| tailwind.config.js | javascript | 15 | 12-app-shell |
| tsconfig.app.json | json | 28 | 12-app-shell |
| tsconfig.json | json | 5 | 12-app-shell |
| tsconfig.node.json | json | 25 | 12-app-shell |
| vite.config.ts | typescript | 73 | 12-app-shell |
