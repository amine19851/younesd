import { describe, it, expect } from 'vitest';
import { AppError, ErrorCode } from '../AppError';

describe('AppError', () => {
  it('creates an AppError correctly', () => {
    const err = new AppError(ErrorCode.NETWORK_ERROR, 'Network down', 503, { ctx: 1 });
    expect(err.name).toBe('AppError');
    expect(err.code).toBe(ErrorCode.NETWORK_ERROR);
    expect(err.message).toBe('Network down');
    expect(err.statusCode).toBe(503);
    expect(err.context).toEqual({ ctx: 1 });
  });

  it('identifies network errors', () => {
    const err1 = new AppError(ErrorCode.NETWORK_ERROR, 'Network down');
    const err2 = new AppError(ErrorCode.SERVER_UNAVAILABLE, 'Server down');
    const err3 = new AppError(ErrorCode.DB_ERROR, 'DB Error');
    expect(err1.isNetworkError()).toBe(true);
    expect(err2.isNetworkError()).toBe(true);
    expect(err3.isNetworkError()).toBe(false);
  });

  it('identifies server errors', () => {
    const err1 = new AppError(ErrorCode.SERVER_UNAVAILABLE, 'Server down');
    const err2 = new AppError(ErrorCode.DB_ERROR, 'Internal', 500);
    const err3 = new AppError(ErrorCode.DB_ERROR, 'Bad Request', 400);
    expect(err1.isServerError()).toBe(true);
    expect(err2.isServerError()).toBe(true);
    expect(err3.isServerError()).toBe(false);
  });

  it('identifies not found errors', () => {
    const err1 = new AppError(ErrorCode.NOT_FOUND, 'Not Found');
    const err2 = new AppError(ErrorCode.DB_ERROR, 'Not Found', 404);
    const err3 = new AppError(ErrorCode.DB_ERROR, 'Bad Request', 400);
    expect(err1.isNotFoundError()).toBe(true);
    expect(err2.isNotFoundError()).toBe(true);
    expect(err3.isNotFoundError()).toBe(false);
  });
});
