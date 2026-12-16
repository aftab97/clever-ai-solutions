// Turns any failure into a clear, classified error for the pipeline UI:
// a stable code, a plain-English message and whether retrying is likely to help.
import { APICallError, NoObjectGeneratedError, NoOutputGeneratedError, RetryError } from "ai";

export interface ClassifiedError {
  code: string;
  message: string;
  retryable: boolean;
  details?: Record<string, unknown>;
}

export class PipelineError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable: boolean,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export function classifyError(err: unknown): ClassifiedError {
  if (err instanceof PipelineError) return { code: err.code, message: err.message, retryable: err.retryable, details: err.details };

  if (RetryError.isInstance(err)) {
    const last = classifyError(err.lastError);
    return { ...last, message: `${last.message} (gave up after ${err.errors.length} attempts)` };
  }
  if (APICallError.isInstance(err)) {
    const status = err.statusCode;
    const code = status === 429 ? "rate_limited" : status === 401 || status === 403 ? "auth_failed" : status && status >= 500 ? "provider_error" : "provider_rejected";
    const hint =
      code === "rate_limited" ? "The model provider is rate limiting; retry in a minute."
      : code === "auth_failed" ? "The provider rejected the API key; check it in the server's environment."
      : code === "provider_error" ? "The model provider had a server error; retrying usually works."
      : "The provider rejected the request (often an unknown model id).";
    return { code, message: `${hint} [${status ?? "no status"}] ${err.message}`.slice(0, 600), retryable: err.isRetryable, details: { status, url: err.url } };
  }
  if (NoObjectGeneratedError.isInstance(err)) {
    return {
      code: "invalid_output",
      message: "The model's answer didn't match the expected format. Retrying often works; if not, try another model.",
      retryable: true,
      details: { raw: err.text?.slice(0, 1000), finishReason: err.finishReason },
    };
  }
  if (NoOutputGeneratedError.isInstance(err)) {
    return { code: "invalid_output", message: "The model didn't return usable structured output. Retry, or try another model.", retryable: true };
  }
  const e = err as Error;
  if (e?.name === "TimeoutError" || e?.name === "AbortError") return { code: "timeout", message: "Timed out waiting for a response.", retryable: true };
  return { code: "unexpected", message: e?.message ?? String(err), retryable: true };
}
