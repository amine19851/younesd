# AI Agents & Automation

SuperPOS utilizes Google's Gemini API (`@google/generative-ai`) and local ML solutions to augment operations.

## 1. AI Agents (`D:\SUPERPOS\src\ai\agents\`)

### `SalesAgent.ts`

- **Purpose:** Analyzes daily/weekly sales data and provides actionable insights (e.g., "These products are selling 20% faster than last week").
- **Inputs:** JSON representations of the `stock_ledger` and `documents`.
- **Outputs:** Formatted Markdown reports displayed in the AI chat UI.

### `RestockAgent.ts`

- **Purpose:** Predicts inventory depletion and generates purchase order proposals.
- **Inputs:** `products.shopStock`, `products.minStock`, and recent sales velocity.
- **Outputs:** An array of suggested restock items with quantities, which can be instantly converted into a draft Purchase Order.

### `AssistantAgent.ts`

- **Purpose:** A general-purpose conversational UI for the user. Parses natural language intents (e.g., "Show me today's sales") and triggers application routing or calls other specific agents.

## 2. Document Processing (OCR)

- **Purpose:** Ingests physical paper supplier invoices.
- **Tools:** Uses Google Gemini Pro Vision (or Tesseract locally) to extract rows of products, quantities, and prices from an image.
- **Integration:** Results are passed to `useStore.ts` -> `ingestOcrInvoice()`, which performs WAC (Weighted Average Cost) calculations and queues an idempotent `POST /api/purchase` payload.

## 3. Key Handling

- **Server:** Keys are loaded via `dotenv` in `config/env.js`.
- **Client:** `VITE_GEMINI_API_KEY` can be used for client-side evaluation, but best practice delegates heavy/secure AI prompts to the server.
