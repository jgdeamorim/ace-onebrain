import { useState, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { cn } from "@/lib/utils";
import { ChevronDown, Loader2, Play, AlertTriangle } from "lucide-react";
import type { OpsCommand } from "./OpsCommandRegistry";

interface OpsCommandCardProps {
  command: OpsCommand;
  onArgPrompt?: (command: OpsCommand) => Promise<Record<string, unknown> | null>;
}

export function OpsCommandCard({ command, onArgPrompt }: OpsCommandCardProps) {
  const [output, setOutput] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const execute = useCallback(async () => {
    let args = command.args ?? {};

    if (command.requiresConfirm && onArgPrompt) {
      const prompted = await onArgPrompt(command);
      if (!prompted) return;
      args = { ...args, ...prompted };
    }

    setLoading(true);
    setError(null);
    setOutput(null);
    setExpanded(true);

    try {
      const raw = await invoke<string>(command.tauriCommand, args);
      if (command.outputMode === "json") {
        try {
          setOutput(JSON.stringify(JSON.parse(raw), null, 2));
        } catch {
          setOutput(raw);
        }
      } else {
        setOutput(raw);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [command, onArgPrompt]);

  const Icon = command.icon;

  return (
    <div className="bg-card/50 border border-border rounded-xl overflow-hidden hover:shadow-md transition-all duration-200 group">
      <div className="flex items-center gap-3 px-4 py-3">
        <div className="h-8 w-8 rounded-lg bg-accent/30 border border-border/50 flex items-center justify-center shrink-0">
          <Icon className="h-4 w-4 text-muted-foreground" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-medium leading-tight">{command.label}</div>
          <div className="text-[11px] text-muted-foreground/70 truncate">
            {command.description}
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {output !== null && (
            <button
              onClick={() => setExpanded(!expanded)}
              className="p-1.5 rounded-md hover:bg-accent/50 transition-colors"
            >
              <ChevronDown
                className={cn(
                  "h-3.5 w-3.5 text-muted-foreground transition-transform duration-200",
                  expanded && "rotate-180"
                )}
              />
            </button>
          )}
          <button
            onClick={execute}
            disabled={loading}
            className={cn(
              "p-1.5 rounded-md transition-colors",
              loading
                ? "text-muted-foreground cursor-wait"
                : "text-primary hover:bg-primary/10"
            )}
          >
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Play className="h-4 w-4" />
            )}
          </button>
        </div>
      </div>

      {expanded && (output !== null || error !== null) && (
        <div className="border-t border-border/50">
          {error ? (
            <div className="px-4 py-3 flex items-start gap-2 bg-red-500/5">
              <AlertTriangle className="h-3.5 w-3.5 text-red-500 mt-0.5 shrink-0" />
              <pre className="text-[11px] text-red-400 font-mono whitespace-pre-wrap break-all">
                {error}
              </pre>
            </div>
          ) : (
            <pre
              className={cn(
                "px-4 py-3 text-[11px] font-mono whitespace-pre-wrap break-all max-h-80 overflow-y-auto custom-scrollbar",
                command.outputMode === "log"
                  ? "bg-zinc-950 text-zinc-300"
                  : "bg-accent/10 text-foreground/80"
              )}
            >
              {output}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
