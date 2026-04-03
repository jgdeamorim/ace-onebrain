const DEFAULT_OLLAMA_URL = "http://localhost:11434";
const DEFAULT_PORT = 11434;

/**
 * Normalizes an Ollama host string into a full URL.
 *
 * Accepts:
 *   - undefined / empty string  → http://localhost:11434
 *   - full URL (http://...)     → returned as-is
 *   - host:port                 → http://host:port
 *   - hostname only             → http://hostname:11434
 *   - IPv6 address              → http://[ipv6]:11434
 */
export function parseOllamaHost(host?: string): string {
  if (!host) return DEFAULT_OLLAMA_URL;

  // Already a full URL
  if (host.startsWith("http://") || host.startsWith("https://")) {
    return host;
  }

  // IPv6 with brackets + port: [::1]:8080
  const bracketIpv6Port = /^\[([^\]]+)\]:(\d+)$/.exec(host);
  if (bracketIpv6Port) {
    return `http://[${bracketIpv6Port[1]}]:${bracketIpv6Port[2]}`;
  }

  // Bare IPv6 address (contains colons but no brackets and no port after last colon that is a valid port)
  // Detect by counting colons: >1 colon = IPv6 (not host:port)
  const colonCount = (host.match(/:/g) || []).length;
  if (colonCount > 1) {
    return `http://[${host}]:${DEFAULT_PORT}`;
  }

  // host:port
  const hostPort = /^([^:]+):(\d+)$/.exec(host);
  if (hostPort) {
    return `http://${hostPort[1]}:${hostPort[2]}`;
  }

  // bare hostname / IP
  return `http://${host}:${DEFAULT_PORT}`;
}

/**
 * Returns the Ollama API base URL from environment or default.
 * Reads OLLAMA_HOST env var (same convention as the official Ollama client).
 */
export function getOllamaApiUrl(): string {
  const envHost =
    typeof process !== "undefined" ? process.env.OLLAMA_HOST : undefined;
  return parseOllamaHost(envHost ?? undefined);
}
