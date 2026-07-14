const fs = require('fs');
let c = fs.readFileSync('server/__tests__/realtimeAuth.test.js', 'utf8');

c = c.replace(
  "import serverModule from '../index.js';",
  "import { createTestApp } from '../testUtils/createTestApp.js';\nimport http from 'http';\nimport socketService from '../services/socketService.js';"
);

c = c.replace('const { server } = serverModule;', '');

c = c.replace(
  "describe('Realtime Channels Auth', () => {",
  "describe('Realtime Channels Auth', () => {\n  let app, db, cleanup;"
);

c = c.replace(
  "testServer = server.listen(0, '127.0.0.1', () => {",
  "const testApp = createTestApp();\n      app = testApp.app;\n      db = testApp.db;\n      cleanup = testApp.cleanup;\n      testServer = http.createServer(app);\n      socketService.initRealtime(testServer);\n      testServer.listen(0, '127.0.0.1', () => {"
);

c = c.replace("process.env.NODE_ENV = 'production';", '');

fs.writeFileSync('server/__tests__/realtimeAuth.test.js', c, 'utf8');
