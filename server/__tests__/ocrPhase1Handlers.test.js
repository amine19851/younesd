// ==========================================
// OCR Phase 1 Handlers & Attachments Tests
// server/__tests__/ocrPhase1Handlers.test.js
// ==========================================

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
const fs = require('fs');
const path = require('path');
const { db } = require('../db');
const { uploadsDir } = require('../config/paths');
const ocrService = require('../services/ocrService');

describe('OCR Phase 1 - Multi-Touchpoint Handlers & Document Attachments', () => {
  const testSupplierId = 'SUP-PH1-TEST-001';

  beforeEach(() => {
    // إعداد مورد تجريبي
    db.prepare('DELETE FROM suppliers WHERE id = ?').run(testSupplierId);
    db.prepare("DELETE FROM supplier_aliases WHERE raw_supplier_name LIKE 'TEST-%'").run();

    db.prepare(
      `INSERT INTO suppliers (id, name, company, phone, balanceCents)
       VALUES (?, ?, ?, ?, ?)`
    ).run(testSupplierId, 'مؤسسة الهضاب للمشروبات', 'HODNA BEVERAGES SARL', '0555998877', 0);
  });

  afterEach(() => {
    db.prepare('DELETE FROM suppliers WHERE id = ?').run(testSupplierId);
    db.prepare("DELETE FROM supplier_aliases WHERE raw_supplier_name LIKE 'TEST-%'").run();
    db.prepare("DELETE FROM document_attachments WHERE entity_id LIKE 'TEST-%'").run();
  });

  describe('مطابقة الموردين وحفظ الأسماء البديلة (Supplier Matching & Aliases)', () => {
    it('يطابق المورد بدقة عبر الاسم التجاري أو اسم الشركة', () => {
      const matchByName = ocrService.matchSupplier('مؤسسة الهضاب للمشروبات');
      expect(matchByName).not.toBeNull();
      expect(matchByName?.id).toBe(testSupplierId);
      expect(matchByName?.matchType).toBe('exact');

      const matchByCompany = ocrService.matchSupplier('HODNA BEVERAGES SARL');
      expect(matchByCompany).not.toBeNull();
      expect(matchByCompany?.id).toBe(testSupplierId);
      expect(matchByCompany?.matchType).toBe('exact');
    });

    it('يحفظ الاسم البديل للمورد ويطابقه تلقائياً (Alias Match)', () => {
      const rawAlias = 'TEST-SARL-HODNA-DISTRIB-ALGER';

      const saveRes = ocrService.saveSupplierAlias(rawAlias, testSupplierId);
      expect(saveRes.success).toBe(true);

      const matched = ocrService.matchSupplier(rawAlias);
      expect(matched).not.toBeNull();
      expect(matched?.id).toBe(testSupplierId);
      expect(matched?.matchType).toBe('alias');
    });

    it('يطابق المورد تقريبياً بالكلمات الأولى (Fuzzy Match)', () => {
      const matched = ocrService.matchSupplier('مؤسسة الهضاب للتوزيع والنقل');
      expect(matched).not.toBeNull();
      expect(matched?.id).toBe(testSupplierId);
      expect(matched?.matchType).toBe('fuzzy');
    });

    it('يرجع null عند عدم وجود أي تطابق أو عند تمرير اسم فارغ أو للموردين المؤرشفين', () => {
      expect(ocrService.matchSupplier('')).toBeNull();
      expect(ocrService.matchSupplier(null)).toBeNull();
      expect(ocrService.matchSupplier('مورد غير موجود إطلاقاً 99999')).toBeNull();

      db.prepare('UPDATE suppliers SET isArchived = 1 WHERE id = ?').run(testSupplierId);
      expect(ocrService.matchSupplier('مؤسسة الهضاب للمشروبات')).toBeNull();
    });

    it('يحدث الاسم البديل للمورد عند التصحيح ويمنع المطابقة الضبابية للكلمات القانونية العامة فقط', () => {
      const altSupplierId = 'SUP-PH1-TEST-002';
      db.prepare('DELETE FROM suppliers WHERE id = ?').run(altSupplierId);
      db.prepare(
        'INSERT INTO suppliers (id, name, company, phone, balanceCents) VALUES (?, ?, ?, ?, ?)'
      ).run(altSupplierId, 'مجمع البركة الغذائي', 'EL BARAKA SARL', '0550111999', 0);

      try {
        ocrService.saveSupplierAlias('TEST-RAW-SUP', testSupplierId);
        ocrService.saveSupplierAlias('TEST-RAW-SUP', altSupplierId);
        const matched = ocrService.matchSupplier('test-raw-sup');
        expect(matched?.id).toBe(altSupplierId);
        expect(ocrService.matchSupplier('SARL')).toBeNull();
      } finally {
        db.prepare('DELETE FROM suppliers WHERE id = ?').run(altSupplierId);
      }
    });
  });

  describe('الأرشفة والمرفقات الرقمية المشفرة (Digital Document Attachments)', () => {
    it('يحفظ المرفق الرقمي ويحسب كود التجزئة SHA-256 ويسجله في قاعدة البيانات', () => {
      const fakeJpegBytes = Buffer.concat([
        Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]),
        Buffer.from('TEST-IMAGE-CONTENT-FOR-OCR'),
      ]);
      const fakeImageBase64 = fakeJpegBytes.toString('base64');
      const entityId = 'TEST-EXP-001';

      const result = ocrService.saveDocumentAttachment({
        entityType: 'expense',
        entityId,
        imageBase64: fakeImageBase64,
        mimeType: 'image/jpeg',
      });

      expect(result).toBeDefined();
      expect(result.id).toBeDefined();
      expect(result.fileHash).toHaveLength(64); // SHA-256 is 64 hex chars
      expect(result.fileSize).toBeGreaterThan(0);

      // التأكد من وجود الملف الفيزيائي في uploads/attachments
      const fullPath = path.join(uploadsDir, result.filePath);
      expect(fs.existsSync(fullPath)).toBe(true);

      // استرجاع المرفقات
      const attachments = ocrService.getDocumentAttachments('expense', entityId);
      expect(attachments).toHaveLength(1);
      expect(attachments[0].id).toBe(result.id);
      expect(attachments[0].file_hash).toBe(result.fileHash);

      // حذف المرفق
      const delResult = ocrService.deleteDocumentAttachment(result.id);
      expect(delResult.success).toBe(true);
      expect(fs.existsSync(fullPath)).toBe(false);

      const emptyList = ocrService.getDocumentAttachments('expense', entityId);
      expect(emptyList).toHaveLength(0);
    });

    it('يمنع تكرار تخزين المرفق لنفس الكيان وبصمة SHA-256 ويعيد المرفق الموجود', () => {
      const fakeJpegBytes = Buffer.concat([
        Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]),
        Buffer.from('TEST-DEDUP-IMAGE-BYTES-W3'),
      ]);
      const base64 = fakeJpegBytes.toString('base64');
      const entityId = 'TEST-EXP-DEDUP-01';

      const first = ocrService.saveDocumentAttachment({
        entityType: 'expense',
        entityId,
        imageBase64: base64,
        mimeType: 'image/jpeg',
      });
      const second = ocrService.saveDocumentAttachment({
        entityType: 'expense',
        entityId,
        imageBase64: base64,
        mimeType: 'image/jpeg',
      });

      expect(first.id).toBeTruthy();
      expect(second.id).toBe(first.id);
      expect(second.deduplicated).toBe(true);
      expect(ocrService.getDocumentAttachments('expense', entityId)).toHaveLength(1);

      ocrService.deleteDocumentAttachment(first.id);
    });

    it('يرمي خطأ عند استدعاء حفظ المرفق بمعاملات ناقصة أو صورة غير صالحة', () => {
      expect(() =>
        ocrService.saveDocumentAttachment({
          entityType: '',
          entityId: '123',
          imageBase64: 'abc',
        })
      ).toThrow();

      expect(() =>
        ocrService.saveDocumentAttachment({
          entityType: 'expense',
          entityId: '123',
          imageBase64: '',
        })
      ).toThrow();

      expect(() =>
        ocrService.saveDocumentAttachment({
          entityType: 'expense',
          entityId: 'TEST-BAD-MIME',
          imageBase64: Buffer.from('<svg></svg>').toString('base64'),
          mimeType: 'image/svg+xml',
        })
      ).toThrow();

      expect(() =>
        ocrService.saveDocumentAttachment({
          entityType: 'unknown_entity',
          entityId: 'TEST-BAD-ENT',
          imageBase64: Buffer.from('abc').toString('base64'),
          mimeType: 'image/jpeg',
        })
      ).toThrow();

      expect(() =>
        ocrService.saveDocumentAttachment({
          entityType: 'expense',
          entityId: 'TEST-SPOOFED-SIG',
          imageBase64: Buffer.from('<script>alert(1)</script>').toString('base64'),
          mimeType: 'image/jpeg',
        })
      ).toThrow();
    });

    it('يمنع حذف ملفات خارج مجلد المرفقات المسموح عند وجود محاولة Path Traversal', () => {
      const outsidePath = path.resolve(uploadsDir, '..', 'test-outside-do-not-delete.tmp');
      fs.writeFileSync(outsidePath, 'keep-me');
      try {
        db.prepare(
          `INSERT INTO document_attachments (id, entity_type, entity_id, file_path, file_hash, mime_type, file_size)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(
          'TEST-EVIL-ATT',
          'expense',
          'TEST-EXP-EVIL',
          '../test-outside-do-not-delete.tmp',
          'h',
          'image/jpeg',
          7
        );
        const delRes = ocrService.deleteDocumentAttachment('TEST-EVIL-ATT');
        expect(delRes.success).toBe(true);
        expect(fs.existsSync(outsidePath)).toBe(true);
      } finally {
        try {
          fs.rmSync(outsidePath, { force: true });
        } catch {
          /* ignore */
        }
      }
    });
  });

  describe('التحقق من حراس الأمان لمعالجات المحطات التخصصية (Validation & API Guards)', () => {
    it('يرفض مسح المصروف إذا كانت الصورة مفقودة', async () => {
      await expect(ocrService.scanExpenseReceipt({ image: '' })).rejects.toThrow();
    });

    it('يرفض مسح ملصق المنتج إذا كانت الصورة مفقودة', async () => {
      await expect(ocrService.scanProductLabel({ image: '' })).rejects.toThrow();
    });

    it('يرفض مسح سند التحصيل إذا كانت الصورة مفقودة', async () => {
      await expect(ocrService.scanPaymentSlip({ image: '' })).rejects.toThrow();
    });
  });
});
