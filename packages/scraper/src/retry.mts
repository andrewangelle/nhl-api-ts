import {
  BadRequestException,
  RateLimitExceededException,
  ResourceNotFoundException,
} from '@nhl-api-ts/sdk';
import type { Reporter } from '#src/logger.mjs';

export const MAX_RETRIES = 6;

export interface RetryDeps {
  reporter: Reporter;
  sleep: (ms: number) => Promise<void>;
  maxRetries?: number;
}

/**
 * Runs `fn` until it succeeds, backing off exponentially. 404 and 400 are
 * fatal; a 429 waits 30 s × 2^n instead of 2 s × 2^n.
 */
export async function withRetry<Result>(
  what: string,
  fn: () => Promise<Result>,
  { reporter, sleep, maxRetries = MAX_RETRIES }: RetryDeps,
): Promise<Result> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (error) {
      const fatal =
        error instanceof ResourceNotFoundException ||
        error instanceof BadRequestException;

      if (fatal || attempt >= maxRetries) {
        throw error;
      }

      const rateLimited = error instanceof RateLimitExceededException;
      const delay = (rateLimited ? 30_000 : 2000) * 2 ** (attempt - 1);
      const err = error as Error;

      reporter.warn(
        `${what} failed (attempt ${attempt}/${maxRetries}), retrying in ${delay / 1000}s: ${err.name} ${err.message}`,
      );

      await sleep(delay);
    }
  }
}
