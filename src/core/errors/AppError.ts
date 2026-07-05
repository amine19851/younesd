export enum ErrorCode {
  NETWORK_ERROR = 'NETWORK_ERROR',
  SERVER_UNAVAILABLE = 'SERVER_UNAVAILABLE',
  NOT_FOUND = 'NOT_FOUND',
  VALIDATION_ERROR = 'VALIDATION_ERROR',
  DB_ERROR = 'DB_ERROR',
  AUTH_ERROR = 'AUTH_ERROR',
  AI_ERROR = 'AI_ERROR',
}

export class AppError extends Error {
  public code: ErrorCode;
  public statusCode?: number;
  public context?: Record<string, unknown>;

  constructor(
    code: ErrorCode,
    message: string,
    statusCode?: number,
    context?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.statusCode = statusCode;
    this.context = context;

    // Set prototype explicitly for extending Error in TypeScript
    Object.setPrototypeOf(this, AppError.prototype);
  }

  public isNetworkError(): boolean {
    return this.code === ErrorCode.NETWORK_ERROR || this.code === ErrorCode.SERVER_UNAVAILABLE;
  }

  public isServerError(): boolean {
    return (
      this.code === ErrorCode.SERVER_UNAVAILABLE ||
      (this.statusCode !== undefined && this.statusCode >= 500)
    );
  }

  public isNotFoundError(): boolean {
    return this.code === ErrorCode.NOT_FOUND || this.statusCode === 404;
  }
}
