/**
 * Retry / replay utilities for local-agent stream handling.
 *
 * Extracted from local_agent_handler.ts to keep that file focused on
 * orchestration logic. All exports are pure functions with no side-effects
 * on module-level state.
 */
import type { ModelMessage } from "ai";

// ── Constants ────────────────────────────────────────────────────────────────

export const MAX_TERMINATED_STREAM_RETRIES = 3;
export const STREAM_RETRY_BASE_DELAY_MS = 400;
export const STREAM_CONTINUE_MESSAGE =
  "[System] Your previous response stream was interrupted by a transient network error. Continue from exactly where you left off and do not repeat text that has already been sent.";

export const RETRYABLE_STREAM_ERROR_STATUS_CODES = new Set([
  408, 429, 500, 502, 503, 504,
]);
export const RETRYABLE_STREAM_ERROR_PATTERNS = [
  "server_error",
  "internal server error",
  "service unavailable",
  "bad gateway",
  "gateway timeout",
  "too many requests",
  "rate_limit",
  "overloaded",
  "econnrefused",
  "enotfound",
  "econnreset",
  "epipe",
  "etimedout",
];

// ── Types ────────────────────────────────────────────────────────────────────

export type RetryReplayEvent =
  | {
      type: "assistant-text";
      text: string;
    }
  | {
      type: "tool-call";
      toolCallId: string;
      toolName: string;
      input: unknown;
    }
  | {
      type: "tool-result";
      toolCallId: string;
      toolName: string;
      output: unknown;
    };

// ── Generic utilities ────────────────────────────────────────────────────────

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function toToolResultOutput(value: unknown): {
  type: "text";
  value: string;
} {
  if (typeof value === "string") {
    return { type: "text", value };
  }
  try {
    return { type: "text", value: JSON.stringify(value) };
  } catch {
    return { type: "text", value: String(value) };
  }
}

export async function delay(ms: number): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, ms));
}

// ── Stream retry helpers ──────────────────────────────────────────────────────

export function buildTerminatedRetryContinuationInstruction(): ModelMessage {
  return {
    role: "user",
    content: [{ type: "text", text: STREAM_CONTINUE_MESSAGE }],
  };
}

function unwrapStreamError(error: unknown): unknown {
  if (isRecord(error) && "error" in error) {
    return error.error;
  }
  return error;
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return `${error.name}: ${error.message}`;
  }
  if (typeof error === "string") {
    return error;
  }
  if (isRecord(error)) {
    if (typeof error.message === "string" && error.message.length > 0) {
      return error.message;
    }
    if ("error" in error) {
      return getErrorMessage(error.error);
    }
    if ("cause" in error) {
      return getErrorMessage(error.cause);
    }
  }
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

export function isTerminatedStreamError(error: unknown): boolean {
  const normalized = unwrapStreamError(error);
  const message = getErrorMessage(normalized).toLowerCase();
  if (message.includes("typeerror: terminated") || message === "terminated") {
    return true;
  }
  const cause =
    isRecord(normalized) && "cause" in normalized
      ? normalized.cause
      : undefined;
  if (cause) {
    return isTerminatedStreamError(cause);
  }
  return false;
}

export function isRetryableProviderStreamError(error: unknown): boolean {
  const normalized = unwrapStreamError(error);
  if (!isRecord(normalized)) {
    return false;
  }

  const statusCode =
    (typeof normalized.statusCode === "number" && normalized.statusCode) ||
    (typeof normalized.status === "number" && normalized.status) ||
    (isRecord(normalized.response) &&
    typeof normalized.response.status === "number"
      ? normalized.response.status
      : undefined);

  if (
    typeof statusCode === "number" &&
    (statusCode >= 500 || RETRYABLE_STREAM_ERROR_STATUS_CODES.has(statusCode))
  ) {
    return true;
  }

  const errorString =
    [
      typeof normalized.message === "string" ? normalized.message : undefined,
      typeof normalized.code === "string" ? normalized.code : undefined,
      typeof normalized.type === "string" ? normalized.type : undefined,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase() || getErrorMessage(normalized).toLowerCase();

  return RETRYABLE_STREAM_ERROR_PATTERNS.some((pattern) =>
    errorString.includes(pattern),
  );
}

export function shouldRetryTransientStreamError(params: {
  error: unknown;
  retryCount: number;
  aborted: boolean;
}): boolean {
  const { error, retryCount, aborted } = params;
  return (
    !aborted &&
    retryCount < MAX_TERMINATED_STREAM_RETRIES &&
    (isTerminatedStreamError(error) || isRetryableProviderStreamError(error))
  );
}

// ── Retry replay capture / replay ────────────────────────────────────────────

export function maybeCaptureRetryReplayEvent(
  retryReplayEvents: RetryReplayEvent[],
  part: unknown,
): void {
  if (!isRecord(part) || typeof part.type !== "string") {
    return;
  }

  if (
    part.type === "tool-call" &&
    typeof part.toolCallId === "string" &&
    typeof part.toolName === "string"
  ) {
    // Keep one emitted tool-call event per toolCallId.
    if (
      retryReplayEvents.some(
        (event) =>
          event.type === "tool-call" && event.toolCallId === part.toolCallId,
      )
    ) {
      return;
    }

    retryReplayEvents.push({
      type: "tool-call",
      toolCallId: part.toolCallId,
      toolName: part.toolName,
      input:
        typeof part.input === "object" && part.input !== null ? part.input : {},
    });
    return;
  }

  if (
    part.type === "tool-result" &&
    typeof part.toolCallId === "string" &&
    typeof part.toolName === "string"
  ) {
    // Keep one emitted tool-result event per toolCallId.
    if (
      retryReplayEvents.some(
        (event) =>
          event.type === "tool-result" && event.toolCallId === part.toolCallId,
      )
    ) {
      return;
    }

    retryReplayEvents.push({
      type: "tool-result",
      toolCallId: part.toolCallId,
      toolName: part.toolName,
      output: part.output,
    });
  }
}

export function maybeAppendRetryReplayForRetry(params: {
  retryReplayEvents: RetryReplayEvent[];
  currentMessageHistoryRef: ModelMessage[];
  accumulatedAiMessagesRef: ModelMessage[];
  onCurrentMessageHistoryUpdate: (next: ModelMessage[]) => void;
}) {
  const {
    retryReplayEvents,
    currentMessageHistoryRef,
    accumulatedAiMessagesRef,
    onCurrentMessageHistoryUpdate,
  } = params;
  const replayMessages: ModelMessage[] = [];
  const pendingAssistantParts: Array<
    | { type: "text"; text: string }
    | {
        type: "tool-call";
        toolCallId: string;
        toolName: string;
        input: unknown;
      }
  > = [];
  const toolCallsWithResult = new Set<string>();
  const toolResultsWithCall = new Set<string>();

  for (const event of retryReplayEvents) {
    if (event.type === "tool-call") {
      toolResultsWithCall.add(event.toolCallId);
      continue;
    }
    if (event.type === "tool-result") {
      toolCallsWithResult.add(event.toolCallId);
    }
  }

  const completedToolExchangeIds = new Set(
    [...toolCallsWithResult].filter((toolCallId) =>
      toolResultsWithCall.has(toolCallId),
    ),
  );

  const flushPendingAssistantMessage = () => {
    if (pendingAssistantParts.length === 0) {
      return;
    }
    replayMessages.push({
      role: "assistant",
      content: [...pendingAssistantParts],
    });
    pendingAssistantParts.length = 0;
  };

  for (const event of retryReplayEvents) {
    if (event.type === "assistant-text") {
      if (!event.text.trim()) {
        continue;
      }
      pendingAssistantParts.push({ type: "text", text: event.text });
      continue;
    }

    if (event.type === "tool-call") {
      if (!completedToolExchangeIds.has(event.toolCallId)) {
        continue;
      }
      pendingAssistantParts.push({
        type: "tool-call",
        toolCallId: event.toolCallId,
        toolName: event.toolName,
        input: event.input,
      });
      continue;
    }

    if (!completedToolExchangeIds.has(event.toolCallId)) {
      continue;
    }
    flushPendingAssistantMessage();
    replayMessages.push({
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          output: toToolResultOutput(event.output),
        },
      ],
    });
  }
  flushPendingAssistantMessage();

  if (replayMessages.length === 0) {
    return;
  }

  onCurrentMessageHistoryUpdate([
    ...currentMessageHistoryRef,
    ...replayMessages,
  ]);
  accumulatedAiMessagesRef.push(...replayMessages);
}

export function maybeCaptureRetryReplayText(
  retryReplayEvents: RetryReplayEvent[] | null,
  text: string,
): void {
  if (!retryReplayEvents || text.length === 0) {
    return;
  }

  const lastEvent = retryReplayEvents[retryReplayEvents.length - 1];
  if (lastEvent?.type === "assistant-text") {
    lastEvent.text += text;
    return;
  }

  retryReplayEvents.push({
    type: "assistant-text",
    text,
  });
}
