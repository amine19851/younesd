const fs = require('fs');
let code = fs.readFileSync('server/routes/aiRoutes.js', 'utf8');

if (!code.includes('requireRole')) {
  code = code.replace("const express = require('express');", "const express = require('express');\nconst { requireRole } = require('../middleware/auth');");
}

code = code.replace("router.post('/ocr/scan-invoice', async (req, res)", "router.post('/ocr/scan-invoice', requireRole('admin', 'manager'), async (req, res)");
code = code.replace("router.post('/ocr/save-alias', (req, res)", "router.post('/ocr/save-alias', requireRole('admin', 'manager'), (req, res)");
code = code.replace("router.get('/predictive-restock', async (req, res)", "router.get('/predictive-restock', requireRole('admin', 'manager'), async (req, res)");
code = code.replace("router.post('/ocr/extract-date', async (req, res)", "router.post('/ocr/extract-date', requireRole('admin', 'manager'), async (req, res)");
code = code.replace("router.post('/upload-bulk', upload.array('images'), async (req, res)", "router.post('/upload-bulk', upload.array('images'), requireRole('admin', 'manager'), async (req, res)");
code = code.replace("router.get('/fetch-temp-image', async (req, res)", "router.get('/fetch-temp-image', requireRole('admin', 'manager'), async (req, res)");
code = code.replace("router.post('/products/bulk-auto-fetch-images', async (req, res)", "router.post('/products/bulk-auto-fetch-images', requireRole('admin', 'manager'), async (req, res)");
code = code.replace("router.post('/products/bulk-auto-categorize', async (req, res)", "router.post('/products/bulk-auto-categorize', requireRole('admin', 'manager'), async (req, res)");

fs.writeFileSync('server/routes/aiRoutes.js', code);
console.log('Updated aiRoutes.js');
