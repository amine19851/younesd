class AppError extends Error {
  constructor(message, statusCode, code, field) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.field = field;
    Error.captureStackTrace(this, this.constructor);
  }
}
module.exports = AppError;
