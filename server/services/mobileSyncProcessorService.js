const { db } = require('../db');

let isWorking = false;
let syncInterval = null;

function fetchAndLockPendingEvents(batchSize = 10) {
  // SQLite RETURNING syntax to lock rows atomically
  const stmt = db.prepare(`
    UPDATE sync_events 
    SET sync_status = 'processing', processed_at = CAST(strftime('%s', 'now') AS INTEGER)
    WHERE event_id IN (
      SELECT event_id FROM sync_events 
      WHERE sync_status = 'pending' 
      ORDER BY created_at ASC 
      LIMIT ?
    )
    RETURNING *;
  `);

  return stmt.all(batchSize);
}

function processSyncEvent(event) {
  try {
    const payload = JSON.parse(event.payload);

    const processTransaction = db.transaction(() => {
      if (event.entity_type === 'inventory_count') {
        // Insert into pending_mobile_counts
        const insertCount = db.prepare(`
          INSERT INTO pending_mobile_counts 
            (event_id, device_id, barcode, counted_quantity, status, created_at)
          VALUES (?, ?, ?, ?, 'pending', CAST(strftime('%s', 'now') AS INTEGER))
        `);
        insertCount.run(
          event.event_id,
          event.device_id,
          event.entity_id, // This is the barcode
          payload.counted
        );
      } else if (event.entity_type === 'receiving') {
        // Feature 2: Back-door receiving (for later)
      }

      const markProcessed = db.prepare(`
        UPDATE sync_events 
        SET sync_status = 'processed' 
        WHERE event_id = ?
      `);
      markProcessed.run(event.event_id);
    });

    processTransaction();
  } catch (error) {
    console.error(`Failed to process event ${event.event_id}:`, error);

    const markFailed = db.prepare(`
      UPDATE sync_events 
      SET sync_status = 'failed', error_message = ?
      WHERE event_id = ?
    `);
    markFailed.run(error.message, event.event_id);
  }
}

function startSyncProcessor(intervalMs = 5000) {
  if (syncInterval) return;
  console.log('[Mobile Sync] Processor worker started.');

  syncInterval = setInterval(() => {
    if (isWorking) return;

    isWorking = true;
    try {
      const events = fetchAndLockPendingEvents(10);

      for (const event of events) {
        processSyncEvent(event);
      }
    } catch (err) {
      console.error('Error in Mobile Sync Processor Loop:', err);
    } finally {
      isWorking = false;
    }
  }, intervalMs);
}

function stopSyncProcessor() {
  if (syncInterval) {
    clearInterval(syncInterval);
    syncInterval = null;
    isWorking = false;
    console.log('[Mobile Sync] Processor worker stopped.');
  }
}

module.exports = {
  startSyncProcessor,
  stopSyncProcessor,
  fetchAndLockPendingEvents,
  processSyncEvent,
};
