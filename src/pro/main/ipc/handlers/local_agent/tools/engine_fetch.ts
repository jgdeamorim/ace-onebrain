/**
 * Shared utility for making fetch requests to the OneBrain engine API.
 * Handles common headers including Authorization and X-OneBrain-Request-Id.
 */

import { readSettings } from "@/main/settings";
import type { AgentContext } from "./types";
import { BrainError, BrainErrorKind } from "@/errors/brain_error";

export const BRAIN_ENGINE_URL =
  process.env.BRAIN_ENGINE_URL ?? "https://engine.#/v1";

export interface EngineFetchOptions extends Omit<RequestInit, "headers"> {
  /** Additional headers to include */
  headers?: Record<string, string>;
}

/**
 * Fetch wrapper for OneBrain engine API calls.
 * Automatically adds Authorization and X-OneBrain-Request-Id headers.
 *
 * @param ctx - The agent context containing the request ID
 * @param endpoint - The API endpoint path (e.g., "/tools/web-search")
 * @param options - Fetch options (method, body, additional headers, etc.)
 * @returns The fetch Response
 * @throws Error if OneBrain Pro API key is not configured
 */
export async function engineFetch(
  ctx: Pick<AgentContext, "brainRequestId">,
  endpoint: string,
  options: EngineFetchOptions = {},
): Promise<Response> {
  const settings = readSettings();
  const apiKey = settings.providerSettings?.auto?.apiKey?.value;

  if (!apiKey) {
    throw new BrainError("OneBrain Pro API key is required", BrainErrorKind.Auth);
  }

  const { headers: extraHeaders, ...restOptions } = options;

  return fetch(`${BRAIN_ENGINE_URL}${endpoint}`, {
    ...restOptions,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
      "X-OneBrain-Request-Id": ctx.brainRequestId,
      ...extraHeaders,
    },
  });
}
