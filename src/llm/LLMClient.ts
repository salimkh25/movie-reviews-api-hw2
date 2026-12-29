export type LLMErrorCode = 'UNAVAILABLE' | 'TIMEOUT' | 'INVALID_RESPONSE';

export class LLMError extends Error {
  constructor(
    public readonly code: LLMErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'LLMError';
  }
}
