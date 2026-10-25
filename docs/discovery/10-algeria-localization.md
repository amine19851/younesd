# Algeria Fiscal & Regional Localization Audit (DISCOVERY-1)

> [!IMPORTANT]
> All regulatory and legal assessments below reflect solely what is currently present in the source code. Every legal and fiscal requirement is marked **[NEEDS ACCOUNTANT CONFIRMATION]**; no tax rules are asserted independently.

---

## 1. Currency Formatting & Decimals

- **Currency Unit:** Algerian Dinar (DZD / دج).
- **Internal Storage:** Computed strictly in integer cents (`*Cents`, where 100 cents = 1.00 DZD). No floating-point money is used in backend financial pathways [CONFIRMED server/money.js:1].
- **Decimal Display:**
  - Sales totals are settled and displayed as whole dinars (or 5 DA increments for scale items) [CONFIRMED settlementRounding.js:70].
  - Sub-dinar centimes (e.g. 0.25 DA, 0.50 DA) are not in physical coin circulation in Algeria; hence, fractional centimes are eliminated at checkout settlement.
- **Arabic Numerals:** Displayed using standard Western Arabic digits (`0-9`) across receipts and UI; Eastern Arabic-Indic numerals (`٠-٩`) are not used.

---

## 2. Invoice Numbering & Fiscal Sequences

- **Current Implementation:**
  - Sales invoices use random UUID strings: `'DOC-SAL-' + crypto.randomUUID()` [CONFIRMED server/services/posService.js:219].
  - Returns use: `'DOC-RET-' + crypto.randomUUID()` [CONFIRMED server/routes/posRoutes.js:478].
- **Gap & Sequentiality Analysis:**
  - There is **no sequential numbering** (e.g. `FAC-2026-00001`, `FAC-2026-00002`).
  - Gaps cannot be tracked or audited because identifiers are non-sequential.
- **Fiscal Compliance:** Under Algerian commerce law, official commercial invoices typically require strict, chronological, gapless sequential numbering per fiscal year **[NEEDS ACCOUNTANT CONFIRMATION]**.

---

## 3. Mandatory Commercial Invoice Fields

| Field Name        | Description                                          | Status in Codebase | Stored Location                                         | Printed on Receipt?               | Fiscal Note                                                                              |
| :---------------- | :--------------------------------------------------- | :----------------- | :------------------------------------------------------ | :-------------------------------- | :--------------------------------------------------------------------------------------- |
| **NIF**           | Numéro d'Identification Fiscale (15 digits)          | **PRESENT**        | `settings.storeNif` [CONFIRMED server/index.js:181]     | Yes [StoreProfileSettings.tsx:60] | Mandatory for tax invoices **[NEEDS ACCOUNTANT CONFIRMATION]**                           |
| **RC**            | Registre de Commerce                                 | **PRESENT**        | `settings.storeRc` [CONFIRMED server/index.js:182]      | Yes [StoreProfileSettings.tsx:68] | Mandatory on commercial bills **[NEEDS ACCOUNTANT CONFIRMATION]**                        |
| **NIS**           | Numéro d'Immatriculation Statistique                 | **PRESENT**        | `settings.storeNis` [CONFIRMED server/index.js:183]     | Yes [StoreProfileSettings.tsx:76] | Required on invoices **[NEEDS ACCOUNTANT CONFIRMATION]**                                 |
| **NIA / AI**      | Numéro d'Article d'Imposition (Article d'imposition) | **MISSING**        | Not defined in schema or settings                       | No                                | Frequently mandatory on Algerian commercial invoices **[NEEDS ACCOUNTANT CONFIRMATION]** |
| **Store Address** | Physical commercial address                          | **PRESENT**        | `settings.storeAddress` [CONFIRMED server/index.js:180] | Yes                               | Mandatory                                                                                |
| **Store Phone**   | Contact telephone number                             | **PRESENT**        | `settings.storePhone` [CONFIRMED server/index.js:179]   | Yes                               | Standard practice                                                                        |

---

## 4. Taxation: TVA, TAP & Stamp Duty (Droit de Timbre)

1. **Value Added Tax (TVA - Taxe sur la Valeur Ajoutée):**
   - **Current Implementation:** `taxPercent` is a dead setting; POS checkout computes 0% tax.
   - **Algerian Context:** Retail rates in Algeria are typically 19% (standard) and 9% (reduced for basic foodstuffs, milk, bread, pharmaceuticals) **[NEEDS ACCOUNTANT CONFIRMATION]**.
   - **Code Status:** No multi-rate TVA breakdown or tax invoice reporting exists in the application.
2. **TAP (Taxe sur l'Activité Professionnelle):**
   - **Current Implementation:** Completely absent from the codebase.
   - **Algerian Context:** Largely eliminated for commercial and production activities in recent finance laws, but needs verification for specific commercial operations **[NEEDS ACCOUNTANT CONFIRMATION]**.
3. **Stamp Duty (Droit de Timbre):**
   - **Current Implementation:** **ZERO logic exists in the codebase**.
   - **Algerian Context:** Cash commercial transactions exceeding 300 DZD historically attract fiscal stamp duties (e.g. 1% or tiered scales capped by fiscal ceilings) **[NEEDS ACCOUNTANT CONFIRMATION]**.
   - **Code Status:** The system makes no calculation or debit for stamp duty on cash invoices.

---

## 5. Language & Regional Conventions

- **Bilingual Switch:**
  - `src/modules/Settings/i18n.ts` contains Arabic (`ar`) and French (`fr`) translations for settings labels.
  - The rest of the application (POS register, receipts, inventory, customers, customer debt statements) is hardcoded in Arabic.
- **Date Formatting:** Uses ISO format `YYYY-MM-DD HH:mm` in database; displays as `DD/MM/YYYY` or standard local time strings in UI.
- **Fiscal Year Closing:** There is no automated annual rollover or fiscal year closure process. The only date-based mechanism is the flawed `lockDateGuard` [CONFIRMED server/middleware/lockDateGuard.js:16].
