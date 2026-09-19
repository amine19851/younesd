function isTestEnvironment() {
  return (
    process.env.NODE_ENV !== 'production' &&
    (process.env.NODE_ENV === 'test' || process.env.E2E_TEST === '1')
  );
}
module.exports = { isTestEnvironment };
