const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { app, db } = require('../index');
const ocrService = require('../services/ocrService');
const { uploadsDir } = require('../config/paths');

// Minimal valid 1x1 PNG buffers with distinct trailing metadata chunks so SHA-256 hashes differ
const PNG_HEADER = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde,
]);

function makePngBase64(tag) {
  return Buffer.concat([PNG_HEADER, Buffer.from(tag, 'utf8')]).toString('base64');
}

describe('Wave OCR-W1 — Phone Multi-Page OCR, Draft Attachment Archival & Promotion', () => {
  const registeredIds = [];
  const createdEntities = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const [eType, eId] of createdEntities.splice(0)) {
      ocrService.deleteEntityAttachments(eType, eId);
    }
    for (const id of registeredIds.splice(0)) {
      const drafts = db.prepare('SELECT id FROM pending_ocr_drafts WHERE device_id = ?').all(id);
      for (const d of drafts) {
        ocrService.deleteEntityAttachments('ocr_draft', String(d.id));
      }
      db.prepare('DELETE FROM pending_ocr_drafts WHERE device_id = ?').run(id);
      db.prepare('DELETE FROM mobile_devices WHERE device_id = ?').run(id);
    }
  });

  async function registerDev(devId) {
    const reg = await request(app)
      .post('/api/mobile/register')
      .set('x-test-role', 'admin')
      .send({ device_id: devId, device_name: 'هاتف OCR متعدد الصفحات' });
    expect(reg.status).toBe(200);
    registeredIds.push(devId);
    return reg.body.token;
  }

  it('accepts multi-page images[], archives all pages under ocr_draft, exposes them on GET /ocr-drafts, and promotes them on import', async () => {
    const devId = 'ocr-w1-multi-dev';
    const token = await registerDev(devId);
    const page1 = makePngBase64('page-one-invoice');
    const page2 = makePngBase64('page-two-invoice');

    const scanSpy = vi.spyOn(ocrService, 'scanSupplierInvoice').mockResolvedValueOnce({
      success: true,
      meta: { supplierName: 'مورد الجملة الوفاق', invoiceNumber: 'BL-991' },
      products: [{ productName: 'سكر أبيض 1كغ', qty: 20, buyPrice: 95, total: 1900 }],
      usedModel: 'gemini-4-hydrogen',
    });

    const res = await request(app)
      .post('/api/phone/ocr')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({
        images: [
          { image: page1, mimeType: 'image/png' },
          { image: page2, mimeType: 'image/png' },
        ],
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.draftId).toBeGreaterThan(0);
    expect(Array.isArray(res.body.attachments)).toBe(true);
    expect(res.body.attachments).toHaveLength(2);
    expect(scanSpy).toHaveBeenCalledTimes(1);
    expect(scanSpy.mock.calls[0][0].images).toHaveLength(2);

    const draftId = res.body.draftId;
    const savedPaths = res.body.attachments.map(att => path.resolve(uploadsDir, att.file_path));
    for (const fullPath of savedPaths) {
      expect(fs.existsSync(fullPath)).toBe(true);
    }

    // GET /api/phone/ocr-drafts returns the archived attachments with the pending draft
    const listRes = await request(app).get('/api/phone/ocr-drafts').set('x-test-role', 'manager');
    expect(listRes.status).toBe(200);
    const found = listRes.body.drafts.find(d => d.id === draftId);
    expect(found).toBeTruthy();
    expect(found.attachments).toHaveLength(2);

    // Promote attachments on import into supplier_invoice
    const targetInvoiceId = 'INV-OCR-W1-991';
    createdEntities.push(['supplier_invoice', targetInvoiceId]);
    const importRes = await request(app)
      .post(`/api/phone/ocr-drafts/${draftId}/status`)
      .set('x-test-role', 'manager')
      .send({
        status: 'imported',
        entityType: 'supplier_invoice',
        entityId: targetInvoiceId,
      });

    expect(importRes.status).toBe(200);
    expect(importRes.body.status).toBe('imported');
    expect(importRes.body.attachmentsPromoted).toBe(2);

    expect(ocrService.getDocumentAttachments('ocr_draft', String(draftId))).toHaveLength(0);
    const promoted = ocrService.getDocumentAttachments('supplier_invoice', targetInvoiceId);
    expect(promoted).toHaveLength(2);
  });

  it('rejects >5 pages on POST /api/phone/ocr and cleans up archived files when a draft is dismissed', async () => {
    const devId = 'ocr-w1-dismiss-dev';
    const token = await registerDev(devId);
    const samplePage = makePngBase64('dismiss-me-page');

    const tooManyRes = await request(app)
      .post('/api/phone/ocr')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({
        images: Array.from({ length: 6 }, () => ({ image: samplePage, mimeType: 'image/png' })),
      });
    expect(tooManyRes.status).toBe(400);

    vi.spyOn(ocrService, 'scanSupplierInvoice').mockResolvedValueOnce({
      success: true,
      meta: { supplierName: 'مورد تجاهل' },
      products: [{ productName: 'منتج اختباري', qty: 1, buyPrice: 100, total: 100 }],
      usedModel: 'gemini-4-hydrogen',
    });

    const createRes = await request(app)
      .post('/api/phone/ocr')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({ imageBase64: samplePage, mimeType: 'image/png' });
    expect(createRes.status).toBe(200);
    expect(createRes.body.attachments).toHaveLength(1);

    const diskPath = path.resolve(uploadsDir, createRes.body.attachments[0].file_path);
    expect(fs.existsSync(diskPath)).toBe(true);

    const dismissRes = await request(app)
      .post(`/api/phone/ocr-drafts/${createRes.body.draftId}/status`)
      .set('x-test-role', 'manager')
      .send({ status: 'dismissed' });
    expect(dismissRes.status).toBe(200);
    expect(dismissRes.body.status).toBe('dismissed');

    expect(
      ocrService.getDocumentAttachments('ocr_draft', String(createRes.body.draftId))
    ).toHaveLength(0);
    expect(fs.existsSync(diskPath)).toBe(false);
  });
});
