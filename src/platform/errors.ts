/**
 * Domain errors thrown by services. Route handlers map them to HTTP responses;
 * the UI maps `code` to a Russian message. Services never build user-facing text.
 */
export type FieldErrors = Record<string, string[]>;

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    public readonly fields?: FieldErrors,
  ) {
    super(code);
    this.name = new.target.name;
  }
}

export class ValidationError extends AppError {
  constructor(fields: FieldErrors, code = "validation_failed") {
    super(400, code, fields);
  }
}

export class UnauthorizedError extends AppError {
  constructor(code = "unauthorized") {
    super(401, code);
  }
}

export class ForbiddenError extends AppError {
  constructor(code = "forbidden") {
    super(403, code);
  }
}

export class NotFoundError extends AppError {
  constructor(code = "not_found") {
    super(404, code);
  }
}

export class ConflictError extends AppError {
  constructor(code: string, fields?: FieldErrors) {
    super(409, code, fields);
  }
}

/** 429: the caller must wait. `retryAfterSeconds` becomes the Retry-After header. */
export class TooManyRequestsError extends AppError {
  constructor(
    public readonly retryAfterSeconds: number,
    code = "too_many_attempts",
  ) {
    super(429, code);
  }
}
