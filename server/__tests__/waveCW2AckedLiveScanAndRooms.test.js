import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'module';
import request from 'supertest';

const require = createRequire(import.meta.url);
const { app, db } = require('../index');
const socketService = require('../services/socketService');

describe('Wave CW-2 — Acknowledged Live POS Scan & Management Socket Rooms', () => {
  let deviceToken = '';
  const deviceId = 'dev-cw2-live-ack';

  beforeEach(async () => {
    socketService.clearPosTerminalsForTests();
    const reg = await request(app)
      .post('/api/mobile/register')
      .set('x-test-role', 'admin')
      .send({ device_id: deviceId, device_name: 'ماسح CW2' });
    deviceToken = reg.body.token;
    db.prepare(
      `INSERT OR REPLACE INTO products (id, name, barcode, category, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock, status)
       VALUES (99201, 'منتج اختبار CW2', '613000992010', 'عام', 100, 150, 10000, 15000, 20, 10, 'active')`
    ).run();
  });

  afterEach(() => {
    socketService.clearPosTerminalsForTests();
  });

  it('routes warehouse mobile socket events to management/pos rooms so managers receive live updates', () => {
    expect(socketService.EVENT_ROOM_MAP.mobile_po_receipts_updated).toBe('management');
    expect(socketService.EVENT_ROOM_MAP.mobile_transfers_updated).toBe('management');
    expect(socketService.EVENT_ROOM_MAP.mobile_counts_updated).toBe('management');
    expect(socketService.EVENT_ROOM_MAP.mobile_device_paired).toBe('management');
    expect(socketService.EVENT_ROOM_MAP.batches_updated).toBe('pos');
    expect(socketService.EVENT_ROOM_MAP.mobile_product_edits_updated).toBe('admin');
  });

  it('rejects live-scan with 409 POS_SCREEN_NOT_READY or POS_MODAL_OPEN when requireActivePos=true and delivers when ready', async () => {
    // 1) No POS terminal open -> 409 POS_SCREEN_NOT_READY
    const resNoPos = await request(app)
      .post('/api/mobile/live-scan')
      .set('x-device-id', deviceId)
      .set('x-device-token', deviceToken)
      .send({
        device_id: deviceId,
        barcode: '613000992010',
        requireActivePos: true,
      });
    expect(resNoPos.status).toBe(409);
    expect(resNoPos.body.code).toBe('POS_SCREEN_NOT_READY');
    expect(resNoPos.body.delivered).toBe(false);

    // 2) POS open but modal blocking (e.g. checkout payment dialog open) -> 409 POS_MODAL_OPEN
    socketService.setPosTerminalStatus('sock-pos-1', {
      terminalId: 'term_1',
      username: 'cashier1',
      ready: true,
      modalBlocking: true,
    });
    const resModal = await request(app)
      .post('/api/mobile/live-scan')
      .set('x-device-id', deviceId)
      .set('x-device-token', deviceToken)
      .send({
        device_id: deviceId,
        barcode: '613000992010',
        requireActivePos: true,
      });
    expect(resModal.status).toBe(409);
    expect(resModal.body.code).toBe('POS_MODAL_OPEN');

    // 3) POS ready and unblocked -> 200 delivered=true + listed in /api/mobile/pos-terminals
    socketService.setPosTerminalStatus('sock-pos-1', {
      terminalId: 'term_1',
      username: 'cashier1',
      ready: true,
      modalBlocking: false,
    });

    const termRes = await request(app)
      .get('/api/mobile/pos-terminals')
      .set('x-device-id', deviceId)
      .set('x-device-token', deviceToken);
    expect(termRes.status).toBe(200);
    expect(termRes.body.terminals).toHaveLength(1);
    expect(termRes.body.terminals[0]).toMatchObject({
      terminalId: 'term_1',
      ready: true,
      modalBlocking: false,
    });

    const resOk = await request(app)
      .post('/api/mobile/live-scan')
      .set('x-device-id', deviceId)
      .set('x-device-token', deviceToken)
      .send({
        device_id: deviceId,
        barcode: '613000992010',
        requireActivePos: true,
      });
    expect(resOk.status).toBe(200);
    expect(resOk.body.success).toBe(true);
    expect(resOk.body.delivered).toBe(true);
    expect(resOk.body.terminalId).toBe('term_1');
    expect(resOk.body.product.name).toBe('منتج اختبار CW2');
  });
});
