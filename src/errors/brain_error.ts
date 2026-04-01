/**
 * Classified application errors for IPC/main-process code.
 * Use {@link BrainError} with a {@link BrainErrorKind} so telemetry can ignore
 * high-volume, non-actionable failures (see `shouldFilterTelemetryException`).
 */

export enum BrainErrorKind {
  Validation = "validation",
  NotFound = "not_found",
  Auth = "auth",
  Precondition = "precondition",
  Conflict = "conflict",
  UserCancelled = "user_cancelled",
  RateLimited = "rate_limited",
  /** Upstream failures; reported to PostHog by default unless you add finer metadata later. */
  External = "external",
  /** Bugs, invariant violations, unexpected failures — always reported. */
  Internal = "internal",
  /** Unclassified; treated as reportable until call sites are migrated. */
  Unknown = "unknown",
}

const TELEMETRY_FILTERED_KINDS: ReadonlySet<BrainErrorKind> = new Set([
  BrainErrorKind.Validation,
  BrainErrorKind.NotFound,
  BrainErrorKind.Auth,
  BrainErrorKind.Precondition,
  BrainErrorKind.Conflict,
  BrainErrorKind.UserCancelled,
  BrainErrorKind.RateLimited,
]);

/**
 * Returns true if this kind should not be sent to PostHog as an `$exception` event.
 */
export function isBrainErrorKindFilteredFromTelemetry(
  kind: BrainErrorKind,
): boolean {
  return TELEMETRY_FILTERED_KINDS.has(kind);
}

export class BrainError extends Error {
  readonly kind: BrainErrorKind;

  constructor(message: string, kind: BrainErrorKind) {
    super(message);
    this.name = "BrainError";
    this.kind = kind;
  }
}

export function isBrainError(error: unknown): error is BrainError {
  return error instanceof BrainError;
}
