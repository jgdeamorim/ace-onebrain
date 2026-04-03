import { useQuery } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";

interface AceStatus {
  running: boolean;
  stage: string;
  gaps_found: number;
  fixed_this_run: number;
  chunks_synced: number;
}

interface AceContainer {
  name: string;
  status: string;
  health: string;
}

interface AceDashboardData {
  status: AceStatus;
  gaps: { total: number; by_severity: Record<string, number> };
  cycles: { total: number; last_cycle: string };
  containers: Record<string, AceContainer>;
  insight: string;
}

interface AceUsage {
  date: string;
  usage: Record<string, Record<string, { tokens: number; cost_usd: number; calls: number }>>;
}

function useAceDashboard() {
  return useQuery({
    queryKey: ["ace-dashboard"],
    queryFn: async () => {
      const raw = await invoke<string>("ace_dashboard", { project: "ace" });
      return JSON.parse(raw) as AceDashboardData;
    },
    refetchInterval: 30000,
  });
}

function useAceHealth() {
  return useQuery({
    queryKey: ["ace-health"],
    queryFn: async () => {
      const raw = await invoke<string>("ace_health");
      return JSON.parse(raw);
    },
    refetchInterval: 15000,
  });
}

function useAceUsage() {
  return useQuery({
    queryKey: ["ace-usage"],
    queryFn: async () => {
      const raw = await invoke<string>("ace_usage");
      return JSON.parse(raw) as AceUsage;
    },
    refetchInterval: 60000,
  });
}

function StatusBadge({ ok }: { ok: boolean }) {
  return (
    <span className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${ok ? "bg-green-500/20 text-green-400" : "bg-red-500/20 text-red-400"}`}>
      {ok ? "ONLINE" : "OFFLINE"}
    </span>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="bg-zinc-900 border border-zinc-800 rounded-lg p-4">
      <h3 className="text-sm font-medium text-zinc-400 mb-3">{title}</h3>
      {children}
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div>
      <div className="text-2xl font-bold text-white">{value}</div>
      <div className="text-xs text-zinc-500">{label}</div>
      {sub && <div className="text-xs text-zinc-600 mt-0.5">{sub}</div>}
    </div>
  );
}

export default function AceDashboardPage() {
  const { data: dashboard, isLoading: dashLoading, error: dashError } = useAceDashboard();
  const { data: health } = useAceHealth();
  const { data: usage } = useAceUsage();

  if (dashLoading) {
    return <div className="p-6 text-zinc-500">Loading ACE dashboard...</div>;
  }

  if (dashError) {
    const isStandalone = String(dashError).includes("standalone") || String(dashError).includes("ACE_GATEWAY_URL");
    return (
      <div className="p-6 space-y-3">
        <div className="flex items-center gap-2">
          <h1 className="text-lg font-semibold text-white">ACE Engine</h1>
          <span className="inline-block px-2 py-0.5 rounded text-xs font-medium bg-zinc-700 text-zinc-400">OFFLINE</span>
        </div>
        {isStandalone ? (
          <div className="bg-zinc-900 border border-zinc-700 rounded-lg p-4 text-sm text-zinc-400">
            <div className="font-medium text-zinc-300 mb-1">Modo standalone ativo</div>
            <div className="text-xs text-zinc-500">OneBrain está rodando independente do vs1. Para conectar ao ACE Engine, defina a variável de ambiente <code className="bg-zinc-800 px-1 rounded">ACE_GATEWAY_URL</code>.</div>
          </div>
        ) : (
          <div className="bg-zinc-900 border border-red-900/50 rounded-lg p-4">
            <div className="text-red-400 text-sm">Falha ao conectar ao ACE: {String(dashError)}</div>
            <div className="text-zinc-600 text-xs mt-1">Verifique ACE_GATEWAY_URL e conectividade de rede.</div>
          </div>
        )}
      </div>
    );
  }

  const status = dashboard?.status;
  const totalCost = usage
    ? Object.values(usage.usage || {}).reduce((sum, providers) =>
        sum + Object.values(providers).reduce((s, p) => s + (p.cost_usd || 0), 0), 0)
    : 0;

  return (
    <div className="p-6 space-y-4 max-w-4xl">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold text-white">ACE Engine</h1>
        <StatusBadge ok={!!health?.status === true || health?.status === "ok"} />
      </div>

      {/* Stats row */}
      <div className="grid grid-cols-4 gap-4">
        <Card title="Engine">
          <Stat label="Stage" value={status?.stage || "—"} sub={status?.running ? "Running" : "Stopped"} />
        </Card>
        <Card title="Gaps">
          <Stat label="Found" value={status?.gaps_found ?? "—"} sub={`${status?.fixed_this_run ?? 0} fixed`} />
        </Card>
        <Card title="Cycles">
          <Stat label="Total" value={dashboard?.cycles?.total ?? "—"} />
        </Card>
        <Card title="Cost Today">
          <Stat label={usage?.date || "—"} value={`$${totalCost.toFixed(3)}`} />
        </Card>
      </div>

      {/* Containers */}
      <Card title="Containers">
        {dashboard?.containers ? (
          <div className="space-y-1">
            {Object.entries(dashboard.containers).map(([name, c]) => (
              <div key={name} className="flex items-center justify-between text-xs py-1 border-b border-zinc-800 last:border-0">
                <span className="text-zinc-300 font-mono">{name}</span>
                <span className={`${c.health === "healthy" || c.status === "running" ? "text-green-400" : "text-yellow-400"}`}>
                  {c.health || c.status || "unknown"}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-zinc-600 text-xs">No container data</div>
        )}
      </Card>

      {/* Usage breakdown */}
      {usage?.usage && (
        <Card title="LLM Usage Today">
          <div className="space-y-2">
            {Object.entries(usage.usage).map(([project, providers]) => (
              <div key={project}>
                <div className="text-xs text-zinc-400 font-medium mb-1">{project}</div>
                {Object.entries(providers).map(([provider, stats]) => (
                  <div key={provider} className="flex items-center justify-between text-xs py-0.5 pl-3">
                    <span className="text-zinc-500">{provider}</span>
                    <span className="text-zinc-300 font-mono">
                      {stats.calls} calls · {stats.tokens} tok · ${stats.cost_usd.toFixed(4)}
                    </span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Insight */}
      {dashboard?.insight && (
        <Card title="Insight">
          <div className="text-xs text-zinc-400 whitespace-pre-wrap">{dashboard.insight}</div>
        </Card>
      )}
    </div>
  );
}
