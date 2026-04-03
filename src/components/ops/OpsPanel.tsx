import { useState, useCallback } from "react";
import { OpsCommandCard } from "./OpsCommandCard";
import {
  OPS_CATEGORIES,
  OPS_COMMANDS,
  getCommandsByCategory,
  type OpsCategory,
  type OpsCommand,
} from "./OpsCommandRegistry";
import { cn } from "@/lib/utils";

export function OpsPanel() {
  const [activeCategory, setActiveCategory] = useState<OpsCategory | "all">("all");
  const [promptDialog, setPromptDialog] = useState<{
    command: OpsCommand;
    resolve: (val: Record<string, unknown> | null) => void;
  } | null>(null);
  const [inputValue, setInputValue] = useState("");

  const commands =
    activeCategory === "all"
      ? OPS_COMMANDS
      : getCommandsByCategory(activeCategory);

  const handleArgPrompt = useCallback(
    (command: OpsCommand): Promise<Record<string, unknown> | null> => {
      return new Promise((resolve) => {
        setInputValue("");
        setPromptDialog({ command, resolve });
      });
    },
    []
  );

  const submitPrompt = () => {
    if (!promptDialog || !inputValue.trim()) return;
    const key = Object.entries(promptDialog.command.args ?? {}).find(
      ([, v]) => v === ""
    )?.[0];
    if (key) {
      promptDialog.resolve({ [key]: inputValue.trim() });
    } else {
      promptDialog.resolve({});
    }
    setPromptDialog(null);
  };

  const cancelPrompt = () => {
    promptDialog?.resolve(null);
    setPromptDialog(null);
  };

  return (
    <div className="space-y-6">
      {/* Category Tabs */}
      <div className="flex items-center gap-1.5 flex-wrap">
        <button
          onClick={() => setActiveCategory("all")}
          className={cn(
            "px-3 py-1.5 rounded-lg text-xs font-medium transition-colors",
            activeCategory === "all"
              ? "bg-primary/10 text-primary border border-primary/20"
              : "text-muted-foreground hover:bg-accent/40 border border-transparent"
          )}
        >
          All
        </button>
        {(Object.entries(OPS_CATEGORIES) as [OpsCategory, (typeof OPS_CATEGORIES)[OpsCategory]][]).map(
          ([key, cat]) => {
            const Icon = cat.icon;
            return (
              <button
                key={key}
                onClick={() => setActiveCategory(key)}
                className={cn(
                  "px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5",
                  activeCategory === key
                    ? "bg-primary/10 text-primary border border-primary/20"
                    : "text-muted-foreground hover:bg-accent/40 border border-transparent"
                )}
              >
                <Icon className="h-3 w-3" />
                {cat.label}
              </button>
            );
          }
        )}
      </div>

      {/* Command Cards */}
      <div className="grid grid-cols-1 gap-3">
        {commands.map((cmd) => (
          <OpsCommandCard
            key={cmd.id}
            command={cmd}
            onArgPrompt={cmd.requiresConfirm ? handleArgPrompt : undefined}
          />
        ))}
      </div>

      {/* Inline prompt dialog for commands that need input */}
      {promptDialog && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center">
          <div className="bg-card border border-border rounded-xl p-6 w-96 shadow-2xl">
            <h3 className="text-sm font-semibold mb-1">
              {promptDialog.command.label}
            </h3>
            <p className="text-xs text-muted-foreground mb-4">
              {promptDialog.command.description}
            </p>
            <input
              type="text"
              autoFocus
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") submitPrompt();
                if (e.key === "Escape") cancelPrompt();
              }}
              placeholder={promptDialog.command.promptPlaceholder ?? "Enter value..."}
              className="w-full px-3 py-2 rounded-lg bg-accent/20 border border-border text-sm font-mono focus:outline-none focus:ring-2 focus:ring-primary/30"
            />
            {promptDialog.command.promptPattern && inputValue.trim() && !new RegExp(promptDialog.command.promptPattern).test(inputValue.trim()) && (
              <p className="text-[10px] text-red-400 mt-1.5">Invalid format</p>
            )}
            <div className="flex justify-end gap-2 mt-4">
              <button
                onClick={cancelPrompt}
                className="px-3 py-1.5 text-xs rounded-lg text-muted-foreground hover:bg-accent/40 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={submitPrompt}
                disabled={
                  !inputValue.trim() ||
                  (!!promptDialog.command.promptPattern &&
                    !new RegExp(promptDialog.command.promptPattern).test(inputValue.trim()))
                }
                className="px-3 py-1.5 text-xs rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 transition-colors disabled:opacity-40"
              >
                Execute
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
