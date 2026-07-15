const express = require('express');
const getIdempotency = require('../services/idempotencyService');
const socketService = require('../services/socketService');

function extractRouteBoilerplate(dbCtx) {
  const { db, recordStockLedgerEntry } = dbCtx;
  const idem = typeof getIdempotency !== 'undefined' ? getIdempotency(db) : null;
  const router = express.Router();
  const { activeClients, broadcastWs } = socketService;

  let _io = null;
  const setIo = instance => {
    _io = instance;
  };
  const io = {
    emit: (...args) => {
      if (_io) _io.emit(...args);
    },
  };

  return { db, recordStockLedgerEntry, idem, router, activeClients, broadcastWs, io, setIo };
}

module.exports = { extractRouteBoilerplate };
