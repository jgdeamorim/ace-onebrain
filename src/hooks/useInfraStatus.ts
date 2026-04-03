import { useState, useEffect, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";

const POLL_INTERVAL = 30_000; // 30s

export interface DatastoreStatus {
  name: string;
  status: "online" | "offline" | "error";
  metrics: string;
  port: string;
  latency_ms: number;
  error: string | null;
}

export interface VpsStatus {
  name: string;
  role: string;
  ip: string;
  status: "online" | "offline" | "error" | "unknown";
  load: string;
  containers: number;
  latency_ms: number;
  error: string | null;
}

export interface InfraResult {
  datastores: DatastoreStatus[];
  vps: VpsStatus[];
  checked_at: string;
}

const STUB: InfraResult = {
  datastores: [
    { name: "Qdrant", status: "offline", metrics: "—", port: "6333", latency_ms: 0, error: "not checked" },
    { name: "MongoDB", status: "offline", metrics: "—", port: "27018", latency_ms: 0, error: "not checked" },
    { name: "Redis", status: "offline", metrics: "—", port: "6379", latency_ms: 0, error: "not checked" },
  ],
  vps: [
    { name: "vs1 (Brain/Control)", role: "brain", ip: "161.97.177.38", status: "unknown", load: "—", containers: 0, latency_ms: 0, error: "not checked" },
  ],
  checked_at: "0",
};

export function useInfraStatus() {
  const [data, setData] = useState<InfraResult>(STUB);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const raw = await invoke<string>("infra_status");
      const parsed = JSON.parse(raw) as InfraResult;
      setData(parsed);
      setError(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // If command not found (dev mode without Rust rebuild), keep stub
      if (msg.includes("not found")) {
        setError(null);
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, POLL_INTERVAL);
    return () => clearInterval(timer);
  }, [refresh]);

  return { data, loading, error, refresh };
}
