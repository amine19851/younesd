const express = require('express');
const getIdempotency = require('../services/idempotencyService');
const socketService = require('../services/socketService');

function extractRouteBoilerplate(dbCtx) {
  const { db, recordStockLedgerEntry } = dbCtx;
  const idem = typeof getIdempotency !== 'undefined' ? getIdempotency(db) : null;
  const router = express.Router();
  const { activeClients, broadcastWs } = socketService;

  return { db, recordStockLedgerEntry, idem, router, activeClients, broadcastWs };
}

module.exports = { extractRouteBoilerplate };
