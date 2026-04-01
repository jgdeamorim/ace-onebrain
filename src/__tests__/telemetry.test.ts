import { describe, expect, it } from "vitest";
import { BrainError, BrainErrorKind } from "@/errors/brain_error"";
import { shouldFilterTelemetryException } from "@/ipc/utils/telemetry";

describe("shouldFilterTelemetryException", () => {
  it("filters the known Supabase auth noise message", () => {
    expect(
      shouldFilterTelemetryException(
        new Error(
          "Supabase access token not found. Please authenticate first.",
        ),
      ),
    ).toBe(true);
  });

  it("filters RateLimitError 429s from retryWithRateLimit", () => {
    const error = new Error("Rate limited (429): Too Many Requests");
    error.name = "RateLimitError";

    expect(shouldFilterTelemetryException(error)).toBe(true);
  });

  it("does not filter non-429 RateLimitError variants", () => {
    const error = new Error("Rate limited (503): Service Unavailable");
    error.name = "RateLimitError";

    expect(shouldFilterTelemetryException(error)).toBe(false);
  });

  it("does not filter different Supabase auth failures", () => {
    expect(
      shouldFilterTelemetryException(
        new Error(
          "Supabase access token not found for organization acme. Please authenticate first.",
        ),
      ),
    ).toBe(false);
  });

  it("filters BrainError kinds that are non-actionable for telemetry", () => {
    expect(
      shouldFilterTelemetryException(
        new BrainError("bad input", BrainErrorKind.Validation),
      ),
    ).toBe(true);
    expect(
      shouldFilterTelemetryException(
        new BrainError("missing", BrainErrorKind.NotFound),
      ),
    ).toBe(true);
  });

  it("does not filter BrainError Internal, External, or Unknown", () => {
    expect(
      shouldFilterTelemetryException(
        new BrainError("bug", BrainErrorKind.Internal),
      ),
    ).toBe(false);
    expect(
      shouldFilterTelemetryException(
        new BrainError("upstream", BrainErrorKind.External),
      ),
    ).toBe(false);
    expect(
      shouldFilterTelemetryException(new BrainError("?", BrainErrorKind.Unknown)),
    ).toBe(false);
  });
});
