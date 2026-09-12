import { z } from 'zod';

// UUID validation (handles the "invalid UUID" error from Retool)
export const RetoolPayloadSchema = z.object({
  documentId: z.string().uuid().optional(),
  query: z.string().min(10, 'Query must be at least 10 characters long'),
  context: z.record(z.string(), z.unknown()).optional(),
  timestamp: z
    .number()
    .int()
    .positive()
    .default(() => Date.now()),
});

export type RetoolPayload = z.infer<typeof RetoolPayloadSchema>;

export class RetoolClient {
  private workflowUrl: string;
  private apiKey: string;

  constructor(workflowUrl: string, apiKey: string) {
    this.workflowUrl = workflowUrl;
    this.apiKey = apiKey;
  }

  async sendTrigger(payload: unknown): Promise<unknown> {
    // 1. Zod Validation (Contract-First)
    const validatedPayload = RetoolPayloadSchema.parse(payload);

    // 2. Fetch API Call
    const response = await fetch(this.workflowUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Workflow-Api-Key': this.apiKey,
      },
      body: JSON.stringify(validatedPayload),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Retool API Error (${response.status}): ${errorText}`);
    }

    return response.json();
  }
}
