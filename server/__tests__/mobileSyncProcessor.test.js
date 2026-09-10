const { db } = require('../db');
const {
  fetchAndLockPendingEvents,
  processSyncEvent,
} = require('../services/mobileSyncProcessorService');

describe('Mobile Sync Processor Worker', () => {
  beforeEach(() => {
    db.prepare('DELETE FROM pending_mobile_counts').run();
    db.prepare('DELETE FROM sync_events').run();
    db.prepare('DELETE FROM mobile_devices').run();

    // Register device
    db.prepare(
      "INSERT INTO mobile_devices (device_id, device_name, is_active, created_at) VALUES (?, ?, 1, CAST(strftime('%s', 'now') AS INTEGER))"
    ).run('device-worker', 'Test Device');
  });

  it('fetches, locks, and processes an inventory_count event', () => {
    // 1. Insert a pending event
    const payload = JSON.stringify({ counted: 20 });
    db.prepare(
      "INSERT INTO sync_events (event_id, device_id, entity_type, entity_id, action, payload, created_at, sync_status) VALUES (?, ?, ?, ?, ?, ?, CAST(strftime('%s', 'now') AS INTEGER), 'pending')"
    ).run('ev-100', 'device-worker', 'inventory_count', '888888', 'INSERT', payload);

    // 2. Fetch and lock
    const events = fetchAndLockPendingEvents(10);
    expect(events.length).toBe(1);
    expect(events[0].sync_status).toBe('processing');

    // 3. Ensure a second fetch gets nothing (lock works)
    const events2 = fetchAndLockPendingEvents(10);
    expect(events2.length).toBe(0);

    // 4. Process event
    processSyncEvent(events[0]);

    // 5. Verify sync_events is 'processed'
    const evCheck = db
      .prepare('SELECT sync_status FROM sync_events WHERE event_id = ?')
      .get('ev-100');
    expect(evCheck.sync_status).toBe('processed');

    // 6. Verify pending_mobile_counts received it
    const counts = db
      .prepare('SELECT * FROM pending_mobile_counts WHERE event_id = ?')
      .all('ev-100');
    expect(counts.length).toBe(1);
    expect(counts[0].barcode).toBe('888888');
    expect(counts[0].counted_quantity).toBe(20);
    expect(counts[0].status).toBe('pending');
  });

  it('marks event as failed if parsing payload throws', () => {
    // 1. Insert corrupt event
    db.prepare(
      "INSERT INTO sync_events (event_id, device_id, entity_type, entity_id, action, payload, created_at, sync_status) VALUES (?, ?, ?, ?, ?, ?, CAST(strftime('%s', 'now') AS INTEGER), 'pending')"
    ).run('ev-bad', 'device-worker', 'inventory_count', '111', 'INSERT', 'invalid-json');

    const events = fetchAndLockPendingEvents(10);

    // Mock console.error to avoid test failure due to error guard
    const originalError = console.error;
    console.error = vi.fn();

    processSyncEvent(events[0]);

    console.error = originalError;

    const evCheck = db
      .prepare('SELECT sync_status, error_message FROM sync_events WHERE event_id = ?')
      .get('ev-bad');
    expect(evCheck.sync_status).toBe('failed');
    expect(evCheck.error_message).toContain('Unexpected token');
  });
});
