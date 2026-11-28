import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import 'fake-indexeddb/auto';
import os from 'os';
import fs from 'fs';
import path from 'path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { computeCartPayableSummary } from '../taxMath';
import { buildLedgerEntries } from '../ledgerBuilder';
import { syncEngine } from '../../sync/syncEngine';
import { db as dexieDb } from '../../../db/database';
import { useStore } from '../../../store/useStore';
import { toProductMetadata } from '../../../shared/utils/scaleBarcode';

describe('Phase 1 POS & Sync Deep Audit Remediations', () => {
  let serverModule: {
    app: { listen: (...args: unknown[]) => Server };
    db: {
      prepare: (s: string) => {
        get: (...a: unknown[]) => unknown;
        all: (...a: unknown[]) => unknown[];
        run: (...a: unknown[]) => { lastInsertRowid: number };
      };
    };
  };
  let testServer: Server;
  let baseUrl: string;
  let tempDir: string;

  beforeAll(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-phase1-'));
    // @ts-expect-error Server CJS entry
    const mod = await import('../../../../server/index.js');
    serverModule = mod.default || mod;
    await new Promise<void>(resolve => {
      testServer = serverModule.app.listen(0, '127.0.0.1', () => {
        const port = (testServer.address() as AddressInfo).port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });
    try {
      if (tempDir && fs.existsSync(tempDir)) fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it('1. computeCartPayableSummary computes exclusive TVA on post-discount HT subtotal with exact rounding', () => {
    const summary = computeCartPayableSummary({
      cart: [{ price: 100, sellPrice: 100, buyPrice: 60, qty: 2, metadata: {} }],
      globalDiscount: 20,
      promoDiscountDzd: 30,
      redeemDiscountDzd: 0,
      taxPolicy: { tvaEnabled: true, taxPercent: 19, tvaMode: 'exclusive' },
      isReturnMode: false,
    });
    // HT: 200 - 20 - 30 = 150 DA -> 19% TVA = 28.50 DA -> rounded whole dinar = 29 DA -> settled 179 DA
    expect(summary.subtotalCents).toBe(20000);
    expect(summary.totalDiscountCents).toBe(5000);
    expect(summary.netAfterDiscountCents).toBe(15000);
    expect(summary.exclusiveAddedTaxCents).toBe(2900);
    expect(summary.settledTotalCents).toBe(17900);
    expect(summary.totalTaxCents).toBe(2900);

    // Balanced ledger entries with taxAmount
    const entries = buildLedgerEntries({
      now: 1700000000000,
      newDocId: 'DOC-TEST-TAX',
      isDebtSettlement: false,
      isNetReturn: false,
      advancePayment: 179,
      paymentMethod: 'cash',
      addChangeToCredit: false,
      effectiveTotal: 179,
      newDebtFromSale: 0,
      usedCreditBalance: 0,
      surplusToCredit: 0,
      taxAmount: 29,
    });
    const taxCredit = entries.find(e => e.account === 'TaxPayable')?.credit;
    const revCredit = entries.find(e => e.account === 'SalesRevenue')?.credit;
    expect(taxCredit).toBe(29);
    expect(revCredit).toBe(150);
  });

  it('2. toProductMetadata safely parses JSON string metadata without wiping packTiers', () => {
    const raw = JSON.stringify({
      packTiers: [{ barcode: '9911', label: 'Pack 6', units: 6, unitPrice: 95 }],
      isComposite: true,
      taxRatePct: 9,
    });
    const parsed = toProductMetadata(raw);
    expect(parsed.packTiers).toHaveLength(1);
    expect(parsed.isComposite).toBe(true);
    expect(parsed.taxRatePct).toBe(9);
  });

  it('3. checkout returns idMap for clientDocId, enforces customer tier when isManualPrice=false, and dedups optimistic documents/ledger', async () => {
    const headers = { 'Content-Type': 'application/json', 'x-test-role': 'admin' };
    const prodRes = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Tier Sync Prod',
        barcode: `TS-${Date.now()}`,
        buyPrice: 50,
        sellPrice: 100,
        wholesalePrice: 80,
        semiWholesalePrice: 90,
        shopStock: 20,
      }),
    });
    const prodId = (await prodRes.json()).product.id;

    const custRes = await fetch(`${baseUrl}/api/customers`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Semi Customer', category: 'semi_wholesale' }),
    });
    const custId = (await custRes.json()).customer.id;

    const clientDocId = `DOC-SALE-${Date.now()}-abc123`;
    const optimisticDoc = {
      id: clientDocId,
      type: 'sale',
      date: new Date().toISOString(),
      amount: 180,
      amountCents: 18000,
      pendingSync: true,
    };
    const optimisticLed = {
      id: `LED-${Date.now()}-SR`,
      date: new Date().toISOString(),
      account: 'SalesRevenue',
      debit: 0,
      credit: 180,
      description: 'opt',
      documentRef: clientDocId,
      pendingSync: true,
    };

    await dexieDb.documents.put(optimisticDoc as never);
    await dexieDb.ledger.put(optimisticLed as never);
    await useStore.getState().setDocuments([optimisticDoc as never]);
    await useStore.getState().setLedger([optimisticLed as never]);

    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        clientDocId,
        customerId: custId,
        // Intentionally pass retail priceCents=10000 with isManualPrice=false -> server must enforce 9000 cents!
        cart: [{ id: prodId, qty: 2, isManualPrice: false, price: 100, priceCents: 10000 }],
        paymentMethod: 'cash',
        amountPaid: 180,
        idempotencyKey: `P1-IDEM-${Date.now()}`,
      }),
    });
    const body = await res.json();
    expect(res.ok).toBe(true);
    expect(body.document.amount).toBe(180); // 2 * 90 DA semi-wholesale enforced!
    expect(body.document.clientDocId).toBe(clientDocId);
    expect(body.idMap?.[clientDocId]).toBe(body.document.id);

    // Reconcile IDs + document + authoritative ledger delta -> zero duplicates
    await syncEngine.reconcileIds(body.idMap);
    await syncEngine.reconcileDocument(body.document);
    await useStore.getState().mergeLedgerDelta([
      {
        id: `LED-${body.document.id}-SR`,
        date: body.document.date,
        account: 'SalesRevenue',
        debit: 0,
        credit: 180,
        description: 'server',
        documentRef: body.document.id,
      },
    ]);

    const docs = useStore.getState().documents;
    expect(docs.filter(d => String(d.id) === body.document.id)).toHaveLength(1);
    expect(docs.filter(d => String(d.id) === clientDocId)).toHaveLength(0);

    const ledEntries = useStore.getState().ledger.filter(l => l.documentRef === body.document.id);
    expect(ledEntries).toHaveLength(1);
    expect(ledEntries[0]?.pendingSync).toBe(false);
  });
});
