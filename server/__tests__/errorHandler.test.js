const { errorHandler } = require('../middleware/errorHandler');

describe('errorHandler middleware', () => {
  it('should neutralize newlines in user-controlled error messages to prevent log injection', () => {
    let consoleOutput = '';
    const originalConsoleError = console.error;
    console.error = msg => {
      consoleOutput += msg + '\n';
    };

    const mockReq = { method: 'GET', originalUrl: '/test', body: {} };
    const mockRes = {
      headersSent: false,
      status: () => mockRes,
      json: () => mockRes,
    };
    const mockNext = () => {};

    const err = new Error('Test error\r\n[FAKE] injected log line');
    err.status = 500;

    try {
      errorHandler(err, mockReq, mockRes, mockNext);
    } finally {
      console.error = originalConsoleError;
    }

    expect(consoleOutput).not.toContain('\r\n[FAKE] injected log line');
    expect(consoleOutput).toContain('Test error  [FAKE] injected log line');
  });
});
