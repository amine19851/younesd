const fs = require('fs');
let code = fs.readFileSync('server/routes/inventoryRoutes.js', 'utf8');

if (!code.includes('requireRole')) {
  code = code.replace(/const express = require\('express'\);/, "const express = require('express');\nconst { requireRole } = require('../middleware/auth');");
}

const routesToProtect = [
  "router.get('/ledger',",
  "router.get('/transactions',",
  "router.post('/products',",
  "router.put('/products/:id',",
  "router.delete('/products/:id',",
  "router.post('/inventory/pack-unpack',",
  "router.post('/inventory/adjust',",
  "router.get('/inventory/adjustments',",
  "router.get('/inventory/ledger',",
  "router.post('/inventory/reconcile',",
  "router.get('/inventory/valuation',",
  "router.post('/purchase',",
  "router.delete('/customers/:id',",
  "router.get('/inventory/sessions',",
  "router.get('/inventory/sessions/:id',"
];

routesToProtect.forEach(route => {
  code = code.replace(new RegExp(route.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&') + ' \\(req, res\\) =>', 'g'), route + " requireRole('admin', 'manager'), (req, res) =>");
});

fs.writeFileSync('server/routes/inventoryRoutes.js', code);
console.log('Updated inventoryRoutes.js');
