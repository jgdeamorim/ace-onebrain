import { useEffect, useCallback, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useAtom } from "jotai";
import {
  aceStatusAtom,
  policyConfigAtom,
  elevationRequestsAtom,
  dynamicRulesAtom,
  policyHistoryAtom,
  governanceLoadingAtom,
  governanceSyncErrorAtom,
} from "@/atoms/policyAtoms";
import type {
  ACEStatus,
  ACEConnectionState,
  PolicyConfig,
  ElevationRequest,
  DynamicRule,
  PolicyChange,
  PolicyDomain,
  PolicyLevel,
} from "@/ipc/types/governance";

const POLL_INTERVAL = 15_000; // 15s health check
const GOVERNANCE_SYNC_INTERVAL = 60_000; // 1min full governance sync

// =============================================================================
// Parse gateway responses into typed objects
// =============================================================================

function parseACEHealth(raw: string): Partial<ACEStatus> {
  try {
    const data = JSON.parse(raw);
    if (data.status === "standalone" || data._standalone) {
      return { state: "offline" as ACEConnectionState, healthScore: 0, projects: [] };
    }
    return {
      state: "connected" as ACEConnectionState,
      healthScore: data.health_score ?? 100,
      projects: data.projects ?? [],
    };
  } catch {
    return { state: "offline" as ACEConnectionState, healthScore: 0 };
  }
}

function parsePolicies(raw: string): PolicyConfig | null {
  try {
    const data = JSON.parse(raw);
    if (data._standalone) return null;
    return data as PolicyConfig;
  } catch {
    return null;
  }
}

// =============================================================================
// Hook
// =============================================================================

export function useACEGateway() {
  const [aceStatus, setAceStatus] = useAtom(aceStatusAtom);
  const [policyConfig, setPolicyConfig] = useAtom(policyConfigAtom);
  const [elevations, setElevations] = useAtom(elevationRequestsAtom);
  const [rules, setRules] = useAtom(dynamicRulesAtom);
  const [history, setHistory] = useAtom(policyHistoryAtom);
  const [loading, setLoading] = useAtom(governanceLoadingAtom);
  const [syncError, setSyncError] = useAtom(governanceSyncErrorAtom);
  const lastSyncRef = useRef<number>(0);

  // --- Health poll (lightweight) ---
  const pollHealth = useCallback(async () => {
    try {
      const raw = await invoke<string>("ace_health");
      const partial = parseACEHealth(raw);

      setAceStatus((prev) => ({
        ...prev,
        ...partial,
        lastSyncAt: new Date().toISOString(),
      }));
      setSyncError(null);
    } catch (err) {
      setAceStatus((prev) => ({
        ...prev,
        state: "offline" as ACEConnectionState,
      }));
      setSyncError(err instanceof Error ? err.message : String(err));
    }
  }, [setAceStatus, setSyncError]);

  // --- Full governance sync (heavier — policies, elevations, rules, history) ---
  const syncGovernance = useCallback(async () => {
    setLoading(true);
    try {
      // Fetch policies from ACE gateway
      const raw = await invoke<string>("ace_governance_get");
      const data = JSON.parse(raw);

      if (data._standalone) {
        // Offline — keep local state
        setLoading(false);
        return;
      }

      if (data.policies) {
        setPolicyConfig(data.policies as PolicyConfig);
      }
      if (data.elevations) {
        setElevations(data.elevations as ElevationRequest[]);
      }
      if (data.rules) {
        setRules(data.rules as DynamicRule[]);
      }
      if (data.history) {
        setHistory(data.history as PolicyChange[]);
      }

      // Update ACE status with governance-specific metrics
      setAceStatus((prev) => ({
        ...prev,
        pendingProposals: data.pending_proposals ?? prev.pendingProposals,
        pendingElevations: data.elevations?.filter((e: ElevationRequest) => e.status === "pending").length ?? prev.pendingElevations,
        actionsToday: data.actions_today ?? prev.actionsToday,
        errorsToday: data.errors_today ?? prev.errorsToday,
        errorRate1h: data.error_rate_1h ?? prev.errorRate1h,
        confidenceAvg7d: data.confidence_avg_7d ?? prev.confidenceAvg7d,
        uptime: data.uptime ?? prev.uptime,
      }));

      lastSyncRef.current = Date.now();
      setSyncError(null);
    } catch (err) {
      // ace_governance_get not implemented yet — fall back to health-only mode
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("command") && msg.includes("not found")) {
        // Expected during development — governance commands not yet in Rust
        // Keep defaults, no error shown
      } else {
        setSyncError(msg);
      }
    } finally {
      setLoading(false);
    }
  }, [setLoading, setPolicyConfig, setElevations, setRules, setHistory, setAceStatus, setSyncError]);

  // --- Update a single policy ---
  const updatePolicy = useCallback(
    async (domain: PolicyDomain, level: PolicyLevel) => {
      // Snapshot for rollback
      const snapshot = policyConfig;

      // Optimistic update
      setPolicyConfig((prev) => ({
        ...prev,
        epoch: prev.epoch + 1,
        updatedAt: new Date().toISOString(),
        policies: prev.policies.map((p) =>
          p.domain === domain
            ? { ...p, level, overriddenAt: new Date().toISOString(), overriddenBy: "founder" as const }
            : p,
        ),
      }));

      // Push to ACE — revert on error
      try {
        await invoke<string>("ace_governance_update", {
          domain,
          level,
        });
      } catch (err) {
        // Revert optimistic update on failure
        setPolicyConfig(snapshot);
        const msg = err instanceof Error ? err.message : String(err);
        // Standalone/offline — keep local change (expected failure)
        if (msg.includes("standalone") || msg.includes("not found")) {
          setPolicyConfig((prev) => ({
            ...prev,
            epoch: prev.epoch + 1,
            updatedAt: new Date().toISOString(),
            policies: prev.policies.map((p) =>
              p.domain === domain
                ? { ...p, level, overriddenAt: new Date().toISOString(), overriddenBy: "founder" as const }
                : p,
            ),
          }));
        } else {
          setSyncError(`Policy update failed: ${msg}`);
        }
      }
    },
    [policyConfig, setPolicyConfig, setSyncError],
  );

  // --- Review elevation request ---
  const reviewElevation = useCallback(
    async (elevationId: string, decision: "approve" | "reject", note?: string) => {
      // Optimistic update
      setElevations((prev) =>
        prev.map((e) =>
          e.id === elevationId
            ? {
                ...e,
                status: decision === "approve" ? ("approved" as const) : ("rejected" as const),
                reviewedAt: new Date().toISOString(),
                reviewNote: note,
              }
            : e,
        ),
      );

      // If approved, update policy level
      const elevation = elevations.find((e) => e.id === elevationId);
      if (decision === "approve" && elevation) {
        await updatePolicy(elevation.domain, elevation.requestedLevel);
      }

      try {
        await invoke<string>("ace_governance_review_elevation", {
          elevationId,
          decision,
          note: note ?? "",
        });
      } catch {
        // Will sync on reconnect
      }
    },
    [setElevations, elevations, updatePolicy],
  );

  // --- Lockdown (all domains to L4) ---
  const lockdown = useCallback(async () => {
    setPolicyConfig((prev) => ({
      ...prev,
      epoch: prev.epoch + 1,
      updatedAt: new Date().toISOString(),
      policies: prev.policies.map((p) => ({
        ...p,
        level: "L4" as PolicyLevel,
        overriddenAt: new Date().toISOString(),
        overriddenBy: "founder" as const,
      })),
    }));

    try {
      await invoke<string>("ace_governance_lockdown");
    } catch {
      // Local lockdown applied even if ACE unreachable
    }
  }, [setPolicyConfig]);

  // --- Polling effects ---
  useEffect(() => {
    // Initial fetch
    pollHealth();
    syncGovernance();

    const healthTimer = setInterval(pollHealth, POLL_INTERVAL);
    const govTimer = setInterval(syncGovernance, GOVERNANCE_SYNC_INTERVAL);

    return () => {
      clearInterval(healthTimer);
      clearInterval(govTimer);
    };
  }, [pollHealth, syncGovernance]);

  return {
    aceStatus,
    policyConfig,
    elevations,
    rules,
    history,
    loading,
    syncError,
    updatePolicy,
    reviewElevation,
    lockdown,
    syncGovernance,
    pollHealth,
  };
}
