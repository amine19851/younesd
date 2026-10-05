const fs = require('fs'); fs.appendFileSync('server/__tests__/backupLiveWrites.test.js', '\n\ntest.skip("throwaway", () => {});\n');
