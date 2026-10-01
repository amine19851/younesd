const express = require('express');
const router = express.Router();

// Import the centralized io shim
const { setIo } = require('./ioShim');

// Import all the new route modules
const { router: productRouter } = require('./productRoutes');
const { router: inventoryOpsRouter } = require('./inventoryOpsRoutes');
const { router: customerRouter } = require('./customerRoutes');
const { router: purchaseRouter } = require('./purchaseRoutes');
const { router: generalRouter } = require('./generalRoutes');

// Mount all the child routers
// Since server/index.js mounts inventoryRoutes at /api, we just use the routers directly
router.use(productRouter);
router.use(inventoryOpsRouter);
router.use(customerRouter);
router.use(purchaseRouter);
router.use(generalRouter);

// Re-export exactly as before for full backward compatibility
module.exports = { router, setIo };
