import { describe, it, expect, vi } from 'vitest';
import { RetoolClient, RetoolPayloadSchema } from '../retoolClient';

describe('RetoolClient SDK', () => {
  it('should throw ZodError for invalid UUID', () => {
    const invalidPayload = {
      documentId: 'not-a-uuid',
      query: 'This is a long enough query',
    };

    expect(() => RetoolPayloadSchema.parse(invalidPayload)).toThrowError(/Invalid/i);
  });

  it('should validate successfully with correct payload', () => {
    const validPayload = {
      documentId: '123e4567-e89b-12d3-a456-426614174000',
      query: 'This is a valid long query for Retool',
    };

    const result = RetoolPayloadSchema.parse(validPayload);
    expect(result.documentId).toBe('123e4567-e89b-12d3-a456-426614174000');
    expect(result.query).toBe('This is a valid long query for Retool');
    expect(typeof result.timestamp).toBe('number');
  });

  it('should make an HTTP POST request with valid payload', async () => {
    // Mock global fetch
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    });
    global.fetch = mockFetch;

    const client = new RetoolClient('http://retool.local/api', 'secret-key');
    const response = await client.sendTrigger({
      query: 'Please review our architecture',
    });

    expect(response).toEqual({ success: true });
    expect(mockFetch).toHaveBeenCalledWith(
      'http://retool.local/api',
      expect.objectContaining({
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Workflow-Api-Key': 'secret-key',
        },
      })
    );
  });
});
