export type ErrorCode =
  | "unauthorized"
  | "validation_error"
  | "invalid_json"
  | "not_found"
  | "conflict"
  | "idempotency_conflict"
  | "webhook_invalid"
  | "webhook_unconfigured"
  | "stripe_error"
  | "method_not_allowed"
  | "not_acceptable"
  | "internal_error";

export interface ErrorDetail {
  path: string;
  message: string;
}

export interface ErrorEnvelope {
  error: {
    code: ErrorCode;
    message: string;
    details?: ErrorDetail[];
    requestId?: string;
  };
}

export class AppError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details?: ErrorDetail[];

  constructor(status: number, code: ErrorCode, message: string, details?: ErrorDetail[]) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function errorEnvelope(
  code: ErrorCode,
  message: string,
  details?: ErrorDetail[],
  requestId?: string,
): ErrorEnvelope {
  return {
    error: {
      code,
      message,
      ...(details && details.length > 0 ? { details } : {}),
      ...(requestId ? { requestId } : {}),
    },
  };
}

export function jsonError(
  status: number,
  code: ErrorCode,
  message: string,
  details?: ErrorDetail[],
  requestId?: string,
): Response {
  return Response.json(errorEnvelope(code, message, details, requestId), { status });
}
