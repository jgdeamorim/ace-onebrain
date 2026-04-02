import { z } from "zod";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

// =============================================================================
// Tauri Migration — Stub Layer
// =============================================================================

/**
 * Default responses for IPC channels not yet implemented in Rust.
 * When invoke() fails (command not found), return these instead of crashing.
 * Channels not listed here return null.
 */
const STUB_RESPONSES: Record<string, unknown> = {
  "list-apps": { apps: [] },
  "get-user-settings": {
    selectedModel: "claude-sonnet-4-6",
    selectedTemplateId: "default",
    providerSettings: {},
    language: "en",
    telemetryConsent: "opted_out",
    hasRunBefore: true,
    autoApproveChanges: false,
    zoomLevel: 1,
  },
  "get-env-vars": {},
  "does-release-note-exist": false,
  "nodejs-status": { installed: true, version: "v24.0.0", path: "/usr/bin/node" },
  "get-user-budget": { used: 0, limit: 999999, remaining: 999999 },
  "free-agent-quota:get-status": { used: 0, limit: 999999 },
  "get-language-model-providers": [],
  "get-language-models": [],
  "get-language-models-by-providers": [],
  "get-custom-themes": [],
  "get-templates": [],
  "get-themes": [],
  "list-versions": [],
  "get-chats": [],
  "prompts:list": [],
  "mcp:list-servers": [],
  "mcp:list-tools": [],
  "mcp:get-tool-consents": {},
  "get-network-status": { online: true },
  "get-system-platform": "linux",
  "get-node-path": "/usr/bin/node",
  "get-custom-apps-folder": null,
  "local-models:list-ollama": [],
  "local-models:list-lmstudio": [],
  "get-app-version": "0.42.0",
  "does-release-note-exist": false,
  "check-ai-rules": { hasRules: false },
  "get-context-paths": [],
  "get-app": null,
  "get-chat": null,
  "set-user-settings": null,
  "set-context-paths": null,
  "list-all-media": [],
  "reload-env-path": null,
  "telemetry:event": null,
  "clear-logs": null,
  "add-log": null,
};

/** Track which channels have been called (for debugging via bridge) */
const _calledChannels: string[] = [];
if (typeof window !== "undefined") {
  (window as any).__ob_ipc_calls = _calledChannels;
}

/**
 * Safe invoke — calls Tauri command, falls back to stub response on error.
 */
async function safeInvoke(channel: string, input: unknown): Promise<unknown> {
  _calledChannels.push(channel);
  try {
    return await invoke(channel, { input });
  } catch {
    if (channel in STUB_RESPONSES) {
      console.warn(`[IPC stub] ${channel} → mock response (not yet implemented in Rust)`);
      return STUB_RESPONSES[channel];
    }
    console.error(`[IPC NOT IMPLEMENTED] ${channel} → no stub exists, returning null`);
    return null;
  }
}

// =============================================================================
// Contract Type Definitions
// =============================================================================

/**
 * Standard IPC contract for invoke/response pattern.
 * Used for request-response style IPC calls.
 */
export interface IpcContract<
  TChannel extends string,
  TInput extends z.ZodType,
  TOutput extends z.ZodType,
> {
  readonly channel: TChannel;
  readonly input: TInput;
  readonly output: TOutput;
}

/**
 * Event contract for pub/sub pattern (main -> renderer).
 * Used for events pushed from main process to renderer.
 */
export interface EventContract<
  TChannel extends string,
  TPayload extends z.ZodType,
> {
  readonly channel: TChannel;
  readonly payload: TPayload;
}

/**
 * Stream contract for invoke + multiple events pattern.
 * Used for streaming responses (e.g., chat streaming).
 */
export interface StreamContract<
  TChannel extends string,
  TInput extends z.ZodType,
  TKey extends string,
  TChunk extends z.ZodType,
  TEnd extends z.ZodType,
  TError extends z.ZodType,
> {
  readonly channel: TChannel;
  readonly input: TInput;
  readonly keyField: TKey;
  readonly events: {
    readonly chunk: { channel: string; payload: TChunk };
    readonly end: { channel: string; payload: TEnd };
    readonly error: { channel: string; payload: TError };
  };
}

// =============================================================================
// Contract Factories
// =============================================================================

/**
 * Creates a typed IPC contract definition.
 * Contract = Single Source of Truth for channel name, input schema, and output schema.
 */
export function defineContract<
  TChannel extends string,
  TInput extends z.ZodType,
  TOutput extends z.ZodType,
>(contract: {
  channel: TChannel;
  input: TInput;
  output: TOutput;
}): IpcContract<TChannel, TInput, TOutput> {
  return contract;
}

/**
 * Creates a typed event contract definition.
 * Used for main -> renderer pub/sub events.
 */
export function defineEvent<
  TChannel extends string,
  TPayload extends z.ZodType,
>(event: {
  channel: TChannel;
  payload: TPayload;
}): EventContract<TChannel, TPayload> {
  return event;
}

/**
 * Creates a typed stream contract definition.
 * Used for invoke + streaming response pattern.
 */
export function defineStream<
  TChannel extends string,
  TInput extends z.ZodType,
  TKey extends string,
  TChunk extends z.ZodType,
  TEnd extends z.ZodType,
  TError extends z.ZodType,
>(
  stream: StreamContract<TChannel, TInput, TKey, TChunk, TEnd, TError>,
): StreamContract<TChannel, TInput, TKey, TChunk, TEnd, TError> {
  return stream;
}

// =============================================================================
// Type Helpers
// =============================================================================

/** Extract the input type from a contract */
export type ContractInput<T> =
  T extends IpcContract<any, infer I, any> ? z.infer<I> : never;

/** Extract the output type from a contract */
export type ContractOutput<T> =
  T extends IpcContract<any, any, infer O> ? z.infer<O> : never;

/** Extract the channel name from a contract */
export type ContractChannel<T> =
  T extends IpcContract<infer C, any, any> ? C : never;

/** Extract the payload type from an event contract */
export type EventPayload<T> =
  T extends EventContract<any, infer P> ? z.infer<P> : never;

/** Extract the channel name from an event contract */
export type EventChannel<T> = T extends EventContract<infer C, any> ? C : never;

// =============================================================================
// Client Generators
// =============================================================================

/** Type to convert contracts object to client methods */
type ClientFromContracts<
  T extends Record<string, IpcContract<string, z.ZodType, z.ZodType>>,
> = {
  [K in keyof T]: (
    input: z.infer<T[K]["input"]>,
  ) => Promise<z.infer<T[K]["output"]>>;
};

/**
 * Creates a typed client from a contracts object.
 * Each contract key becomes a method name, types are derived automatically.
 *
 * @example
 * const appContracts = {
 *   createApp: defineContract({ channel: "create-app", input: ..., output: ... }),
 *   deleteApp: defineContract({ channel: "delete-app", input: ..., output: ... }),
 * };
 * const appClient = createClient(appContracts);
 * // appClient.createApp(params) - params/result types derived automatically
 */
export function createClient<
  T extends Record<string, IpcContract<string, z.ZodType, z.ZodType>>,
>(contracts: T): ClientFromContracts<T> {
  const client = {} as ClientFromContracts<T>;
  for (const [methodName, contract] of Object.entries(contracts)) {
    (client as any)[methodName] = async (input: unknown) => {
      return safeInvoke(contract.channel, input);
    };
  }
  return client;
}

// =============================================================================
// Event Client Generator
// =============================================================================

/** Capitalize first letter of a string type */
type Capitalize<S extends string> = S extends `${infer F}${infer R}`
  ? `${Uppercase<F>}${R}`
  : S;

/** Type to convert event contracts object to event client methods */
type EventClientFromContracts<
  T extends Record<string, EventContract<string, z.ZodType>>,
> = {
  [K in keyof T as `on${Capitalize<string & K>}`]: (
    handler: (payload: z.infer<T[K]["payload"]>) => void,
  ) => () => void; // Returns unsubscribe function
};

/**
 * Creates a typed event client from an events object.
 * Each event key becomes an on<Key> method, types are derived automatically.
 *
 * @example
 * const agentEvents = {
 *   todosUpdate: defineEvent({ channel: "agent-tool:todos-update", payload: ... }),
 * };
 * const agentEventClient = createEventClient(agentEvents);
 * // agentEventClient.onTodosUpdate(handler) -> unsubscribe fn
 */
export function createEventClient<
  T extends Record<string, EventContract<string, z.ZodType>>,
>(events: T): EventClientFromContracts<T> {
  const client = {} as EventClientFromContracts<T>;

  for (const [key, event] of Object.entries(events)) {
    const methodName = `on${key.charAt(0).toUpperCase()}${key.slice(1)}`;
    (client as any)[methodName] = (handler: (payload: unknown) => void) => {
      let unlisten: UnlistenFn | null = null;

      listen(event.channel, (ev: { payload: unknown }) => {
        const parsed = event.payload.safeParse(ev.payload);
        if (parsed.success) {
          handler(parsed.data);
        } else {
          console.error(
            `[${event.channel}] Invalid payload:`,
            parsed.error.format(),
          );
        }
      }).then((fn) => {
        unlisten = fn;
      });

      return () => {
        unlisten?.();
      };
    };
  }

  return client;
}

// =============================================================================
// Stream Client Generator
// =============================================================================

/**
 * Creates a typed stream client from a stream contract.
 * Manages callbacks internally and routes events by key field.
 *
 * @example
 * const chatStreamContract = defineStream({
 *   channel: "chat:stream",
 *   input: ChatStreamParamsSchema,
 *   keyField: "chatId",
 *   events: { chunk: ..., end: ..., error: ... },
 * });
 * const chatStreamClient = createStreamClient(chatStreamContract);
 * chatStreamClient.start({ chatId: 123, prompt: "Hello" }, { onChunk, onEnd, onError });
 */
export function createStreamClient<
  TChannel extends string,
  TInput extends z.ZodType,
  TKey extends string,
  TChunk extends z.ZodType,
  TEnd extends z.ZodType,
  TError extends z.ZodType,
>(contract: StreamContract<TChannel, TInput, TKey, TChunk, TEnd, TError>) {
  type Input = z.infer<TInput>;
  type KeyValue = string | number;

  const streams = new Map<
    KeyValue,
    {
      onChunk: (data: z.infer<TChunk>) => void;
      onEnd: (data: z.infer<TEnd>) => void;
      onError: (data: z.infer<TError>) => void;
    }
  >();

  let listenersSetUp = false;

  const setupListeners = () => {
    if (listenersSetUp) return;

    listen(contract.events.chunk.channel, (ev: { payload: unknown }) => {
      const parsed = contract.events.chunk.payload.safeParse(ev.payload);
      if (parsed.success) {
        const key = (parsed.data as Record<string, unknown>)[
          contract.keyField
        ] as KeyValue;
        streams.get(key)?.onChunk(parsed.data);
      }
    });

    listen(contract.events.end.channel, (ev: { payload: unknown }) => {
      const parsed = contract.events.end.payload.safeParse(ev.payload);
      if (parsed.success) {
        const key = (parsed.data as Record<string, unknown>)[
          contract.keyField
        ] as KeyValue;
        streams.get(key)?.onEnd(parsed.data);
        streams.delete(key);
      }
    });

    listen(contract.events.error.channel, (ev: { payload: unknown }) => {
      const parsed = contract.events.error.payload.safeParse(ev.payload);
      if (parsed.success) {
        const key = (parsed.data as Record<string, unknown>)[
          contract.keyField
        ] as KeyValue;
        streams.get(key)?.onError(parsed.data);
        streams.delete(key);
      }
    });

    listenersSetUp = true;
  };

  return {
    start(
      input: Input,
      callbacks: {
        onChunk: (data: z.infer<TChunk>) => void;
        onEnd: (data: z.infer<TEnd>) => void;
        onError: (data: z.infer<TError>) => void;
      },
    ): void {
      setupListeners();

      const key = (input as Record<string, unknown>)[
        contract.keyField
      ] as KeyValue;
      streams.set(key, callbacks);

      safeInvoke(contract.channel, input).catch((err: Error) => {
        callbacks.onError({
          [contract.keyField]: key,
          error: err instanceof Error ? err.message : String(err),
        } as any);
        streams.delete(key);
      });
    },

    cancel(key: KeyValue): void {
      streams.delete(key);
    },

    isActive(key: KeyValue): boolean {
      return streams.has(key);
    },
  };
}

// =============================================================================
// Channel Extraction Helpers
// =============================================================================

/**
 * Extract all invoke channels from a contracts object.
 * Used for building the preload whitelist.
 */
export function getInvokeChannels<
  T extends Record<string, { channel: string }>,
>(contracts: T): T[keyof T]["channel"][] {
  return Object.values(contracts).map((c) => c.channel);
}

/**
 * Extract all receive (event) channels from an events object.
 * Used for building the preload whitelist.
 */
export function getReceiveChannels<
  T extends Record<string, { channel: string }>,
>(events: T): T[keyof T]["channel"][] {
  return Object.values(events).map((e) => e.channel);
}

/**
 * Extract all channels from a stream contract (invoke + events).
 */
export function getStreamChannels<
  TChannel extends string,
  TInput extends z.ZodType,
  TKey extends string,
  TChunk extends z.ZodType,
  TEnd extends z.ZodType,
  TError extends z.ZodType,
>(
  stream: StreamContract<TChannel, TInput, TKey, TChunk, TEnd, TError>,
): { invoke: TChannel; receive: string[] } {
  return {
    invoke: stream.channel,
    receive: [
      stream.events.chunk.channel,
      stream.events.end.channel,
      stream.events.error.channel,
    ],
  };
}
