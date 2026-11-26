const http = require('http');
const { io: Client } = require('socket.io-client');
const {
  initRealtime,
  updateCustomerDisplay,
  getLatestCustomerDisplayState,
} = require('../services/socketService');

describe('SocketService Customer Display Hybrid Broadcast', () => {
  let server;
  let port;
  let ioServer;

  beforeAll(async () => {
    server = http.createServer();
    const realtime = initRealtime(server);
    ioServer = realtime.io;

    await new Promise(resolve => {
      server.listen(0, () => {
        port = server.address().port;
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (ioServer) {
      await new Promise(resolve => ioServer.close(resolve));
    }
    if (server) {
      await new Promise(resolve => server.close(resolve));
    }
  });

  it('allows customer display client to connect without JWT token', async () => {
    const client = Client(`http://localhost:${port}`, {
      auth: { isCustomerDisplay: true },
      transports: ['websocket'],
    });

    await new Promise((resolve, reject) => {
      client.on('connect', () => {
        expect(client.connected).toBe(true);
        client.disconnect();
        resolve();
      });
      client.on('connect_error', err => {
        reject(err);
      });
    });
  });

  it('immediately receives latest customer display state upon join', async () => {
    updateCustomerDisplay({
      cart: [{ cartItemId: 'item-1', name: 'الحليب', price: 100, qty: 2 }],
      total: 200,
      isReturnMode: false,
      discount: 0,
    });

    const client = Client(`http://localhost:${port}`, {
      auth: { isCustomerDisplay: true },
      transports: ['websocket'],
    });

    const statePromise = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Timed out waiting for state')), 2000);
      client.on('customer_display:update', state => {
        clearTimeout(timeout);
        resolve(state);
      });
    });

    client.emit('customer_display:join');
    const state = await statePromise;

    expect(state.total).toBe(200);
    expect(state.cart.length).toBe(1);
    expect(state.cart[0].name).toBe('الحليب');
    expect(state.updatedAt).toBeGreaterThan(0);

    client.disconnect();
  });

  it('broadcasts updates from cashier to connected customer display client', async () => {
    const displayClient = Client(`http://localhost:${port}`, {
      auth: { isCustomerDisplay: true },
      transports: ['websocket'],
    });

    await new Promise(resolve => displayClient.on('connect', resolve));
    displayClient.emit('customer_display:join');

    const updatePromise = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Timed out waiting for update')), 2000);
      displayClient.on('customer_display:update', state => {
        if (state.total === 450) {
          clearTimeout(timeout);
          resolve(state);
        }
      });
    });

    // POS cashier updates cart
    const cashierClient = Client(`http://localhost:${port}`, {
      auth: { role: 'cashier' },
      transports: ['websocket'],
    });
    await new Promise(resolve => cashierClient.on('connect', resolve));

    cashierClient.emit('customer_display:update', {
      cart: [{ cartItemId: 'item-2', name: 'زيت الزيتون', price: 450, qty: 1 }],
      total: 450,
      isReturnMode: false,
      discount: 0,
      updatedAt: Date.now(),
    });

    const receivedState = await updatePromise;
    expect(receivedState.total).toBe(450);
    expect(receivedState.cart[0].name).toBe('زيت الزيتون');

    const latest = getLatestCustomerDisplayState();
    expect(latest.total).toBe(450);

    cashierClient.disconnect();
    displayClient.disconnect();
  });

  it('isolates customer display streams by terminalId so terminals never mix carts', async () => {
    const displayA = Client(`http://localhost:${port}`, {
      auth: { isCustomerDisplay: true, terminalId: 'pos_desk_A' },
      transports: ['websocket'],
    });
    const displayB = Client(`http://localhost:${port}`, {
      auth: { isCustomerDisplay: true, terminalId: 'pos_desk_B' },
      transports: ['websocket'],
    });

    await Promise.all([
      new Promise(resolve => displayA.on('connect', resolve)),
      new Promise(resolve => displayB.on('connect', resolve)),
    ]);

    const bEvents = [];
    displayB.on('customer_display:update', state => {
      if (state.total > 0) bEvents.push(state);
    });

    const aUpdatePromise = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Timed out waiting for A update')), 2000);
      displayA.on('customer_display:update', state => {
        if (state.total === 770) {
          clearTimeout(timeout);
          resolve(state);
        }
      });
    });

    const cashierClient = Client(`http://localhost:${port}`, {
      auth: { role: 'cashier', terminalId: 'pos_desk_A' },
      transports: ['websocket'],
    });
    await new Promise(resolve => cashierClient.on('connect', resolve));

    cashierClient.emit('customer_display:update', {
      terminalId: 'pos_desk_A',
      cart: [{ cartItemId: 'item-a', name: 'حليب', price: 770, qty: 1 }],
      total: 770,
      isReturnMode: false,
      discount: 0,
      updatedAt: Date.now(),
    });

    const receivedA = await aUpdatePromise;
    expect(receivedA.total).toBe(770);
    expect(receivedA.terminalId).toBe('pos_desk_A');

    await new Promise(r => setTimeout(r, 150));
    expect(bEvents.some(e => e.total === 770)).toBe(false);
    expect(getLatestCustomerDisplayState('pos_desk_A').total).toBe(770);
    expect(getLatestCustomerDisplayState('pos_desk_B').total).toBe(0);

    cashierClient.disconnect();
    displayA.disconnect();
    displayB.disconnect();
  });
});
