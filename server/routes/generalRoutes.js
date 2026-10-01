const express = require('express');
const { requireRole } = require('../middleware/auth');
const router = express.Router();
const { db } = require('../db');

// ==========================================
// GET /api/ledger
// ==========================================
router.get('/ledger', requireRole('admin'), (req, res) => {
  try {
    const tableExists = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='ledger'")
      .get();
    if (tableExists) {
      const ledger = db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all();
      res.json(ledger);
    } else {
      res.json([]);
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// GET /api/documents
// ==========================================
router.get('/documents', requireRole('admin', 'manager'), (req, res) => {
  try {
    const tableExists = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='documents'")
      .get();
    if (tableExists) {
      res.json(db.prepare('SELECT * FROM documents').all());
    } else {
      res.json([]);
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// GET /api/transactions
// ==========================================
router.get('/transactions', requireRole('admin', 'manager'), (req, res) => {
  try {
    const tableExists = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='transactions'")
      .get();
    if (tableExists) {
      res.json(db.prepare('SELECT * FROM transactions').all());
    } else {
      res.json([]);
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = { router };
