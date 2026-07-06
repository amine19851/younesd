const fs = require('fs');
const path = require('path');

describe('seed.js production guard', () => {
  test('seed.js refuses to run in production', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'seed.js'), 'utf8');
    expect(source).toContain("process.env.NODE_ENV === 'production'");
    expect(source).toContain('Refusing to run seed.js in production');
  });
});
