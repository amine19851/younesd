class AppError extends Error {
  constructor(message, statusCode, code, field, details) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.field = field;
    if (details !== undefined) {
      this.details = details;
    }
    Error.captureStackTrace(this, this.constructor);
  }
}
module.exports = AppError;
