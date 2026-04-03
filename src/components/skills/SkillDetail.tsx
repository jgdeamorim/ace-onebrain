import { useState } from "react";
import { Zap, Brain, Hand, Clock, DollarSign, Timer, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import type { SkillEntry } from "@/ipc/utils/skills_loader";
import { useSkillInterceptor } from "@/hooks/useSkillInterceptor";

// ─── Icon helpers (mirror SkillCard) ─────────────────────────────────────────

const TYPE_ICON = {
  static:     Zap,
  contextual: Brain,
  manual:     Hand,
} as const satisfies Record<SkillEntry["frontmatter"]["type"], React.ElementType>;

const TYPE_COLOR = {
  static:     "text-yellow-400",
  contextual: "text-blue-400",
  manual:     "text-purple-400",
} as const satisfies Record<SkillEntry["frontmatter"]["type"], string>;

// ─── Markdown renderer (lightweight, no external dep) ─────────────────────────
// Renders code fences and headings only; everything else as plain text.

function SimpleMarkdown({ content }: { content: string }) {
  const lines = content.split("\n");
  const elements: React.ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.trimStart().startsWith("```")) {
      const lang = line.trim().slice(3).trim() || "text";
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trimStart().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      elements.push(
        <pre
          key={key++}
          className="bg-zinc-950 border border-border/50 rounded-lg p-3 text-[11px] text-zinc-300 font-mono overflow-x-auto my-2 whitespace-pre-wrap"
          data-lang={lang}
        >
          {codeLines.join("\n")}
        </pre>,
      );
      i++; // skip closing ```
      continue;
    }

    // Heading
    const hMatch = line.match(/^(#{1,4})\s+(.*)/);
    if (hMatch) {
      const level = hMatch[1].length;
      const text = hMatch[2];
      const cls = [
        "font-semibold",
        level === 1 ? "text-base mt-4 mb-1" :
        level === 2 ? "text-sm mt-3 mb-1 text-foreground/90" :
        "text-xs mt-2 mb-0.5 text-muted-foreground uppercase tracking-wide",
      ].join(" ");
      elements.push(<p key={key++} className={cls}>{text}</p>);
      i++;
      continue;
    }

    // List item
    if (line.match(/^\s*[-*]\s/)) {
      elements.push(
        <li key={key++} className="text-[11px] text-muted-foreground ml-3 list-disc list-inside">
          {line.replace(/^\s*[-*]\s/, "")}
        </li>,
      );
      i++;
      continue;
    }

    // Empty line
    if (!line.trim()) {
      elements.push(<div key={key++} className="h-1" />);
      i++;
      continue;
    }

    // Plain paragraph
    elements.push(
      <p key={key++} className="text-[11px] text-muted-foreground/90 leading-relaxed">
        {line}
      </p>,
    );
    i++;
  }

  return <div className="space-y-0.5">{elements}</div>;
}

// ─── SkillDetail ──────────────────────────────────────────────────────────────

interface SkillDetailProps {
  skill: SkillEntry;
  onClose?: () => void;
}

type Tab = "content" | "history";

export function SkillDetail({ skill, onClose }: SkillDetailProps) {
  const [tab, setTab] = useState<Tab>("content");
  const { historyFor, clearHistory } = useSkillInterceptor();

  const { frontmatter, content } = skill;
  const Icon = TYPE_ICON[frontmatter.type];
  const iconColor = TYPE_COLOR[frontmatter.type];
  const history = historyFor(frontmatter.name);

  return (
    <div className="flex flex-col h-full border-l border-border bg-card/30">
      {/* Header */}
      <div className="flex items-start gap-3 p-4 border-b border-border">
        <div className={cn("shrink-0 mt-0.5", iconColor)}>
          <Icon className="h-5 w-5" />
        </div>
        <div className="flex-1 min-w-0">
          <h2 className="text-sm font-semibold">{frontmatter.name}</h2>
          <p className="text-[11px] text-muted-foreground mt-0.5">{frontmatter.description}</p>
        </div>
        {onClose && (
          <button
            onClick={onClose}
            className="text-muted-foreground hover:text-foreground transition-colors shrink-0"
            aria-label="Close detail panel"
          >
            ×
          </button>
        )}
      </div>

      {/* Metadata strip */}
      <div className="flex items-center gap-3 px-4 py-2 border-b border-border/50 bg-accent/10 text-[10px] text-muted-foreground">
        <span>Type: <strong className="text-foreground">{frontmatter.type}</strong></span>
        <span>Priority: <strong className="text-foreground">{frontmatter.priority ?? "—"}</strong></span>
        {frontmatter.triggers && (
          <span>Triggers: <strong className="text-foreground">{frontmatter.triggers.join(", ")}</strong></span>
        )}
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 px-4 pt-3 border-b border-border/50">
        {(["content", "history"] as Tab[]).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={cn(
              "px-3 py-1.5 text-xs font-medium rounded-t-md border-b-2 transition-colors",
              tab === t
                ? "border-primary text-primary"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t === "content" ? "Documentation" : `History (${history.length})`}
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-4">
        {tab === "content" ? (
          <SimpleMarkdown content={content} />
        ) : (
          <div className="space-y-3">
            {history.length === 0 ? (
              <p className="text-[11px] text-muted-foreground/60 italic">
                No executions recorded yet. This skill will be tracked automatically when used.
              </p>
            ) : (
              <>
                <div className="flex justify-end">
                  <button
                    onClick={clearHistory}
                    className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-red-400 transition-colors"
                  >
                    <Trash2 className="h-3 w-3" />
                    Clear all
                  </button>
                </div>
                {[...history].reverse().map((entry, idx) => (
                  <div
                    key={idx}
                    className="bg-card/60 border border-border/50 rounded-lg p-3 space-y-2"
                  >
                    <div className="flex items-center gap-3 text-[10px] text-muted-foreground">
                      <span className="flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {new Date(entry.timestamp).toLocaleString()}
                      </span>
                      {entry.latencyMs !== undefined && (
                        <span className="flex items-center gap-1">
                          <Timer className="h-3 w-3" />
                          {entry.latencyMs}ms
                        </span>
                      )}
                      {entry.costUSD !== undefined && (
                        <span className="flex items-center gap-1">
                          <DollarSign className="h-3 w-3" />
                          ${entry.costUSD.toFixed(4)}
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-muted-foreground/70 font-mono truncate">
                      In: {entry.input.slice(0, 120)}{entry.input.length > 120 ? "…" : ""}
                    </div>
                    <div className="text-[10px] text-foreground/70 font-mono truncate">
                      Out: {entry.output.slice(0, 120)}{entry.output.length > 120 ? "…" : ""}
                    </div>
                  </div>
                ))}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
