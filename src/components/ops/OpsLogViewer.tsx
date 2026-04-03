import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

interface OpsLogViewerProps {
  lines: string[];
  maxLines?: number;
  autoScroll?: boolean;
  className?: string;
}

const ANSI_REGEX = /\x1b\[[0-9;]*m/g;

function classifyLine(line: string): "error" | "warn" | "info" | "debug" | "plain" {
  const clean = line.replace(ANSI_REGEX, "").toLowerCase();
  if (clean.includes("error") || clean.includes("fatal") || clean.includes("panic")) return "error";
  if (clean.includes("warn")) return "warn";
  if (clean.includes("debug") || clean.includes("trace")) return "debug";
  if (clean.includes("info")) return "info";
  return "plain";
}

const LINE_COLORS: Record<ReturnType<typeof classifyLine>, string> = {
  error: "text-red-400",
  warn: "text-amber-400",
  info: "text-sky-400",
  debug: "text-zinc-500",
  plain: "text-zinc-300",
};

export function OpsLogViewer({
  lines,
  maxLines = 500,
  autoScroll = true,
  className,
}: OpsLogViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const displayed = lines.slice(-maxLines);

  useEffect(() => {
    if (autoScroll && containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [displayed.length, autoScroll]);

  if (displayed.length === 0) {
    return (
      <div className={cn("bg-zinc-950 rounded-lg p-4 text-center text-zinc-500 text-xs font-mono", className)}>
        No log output yet. Run a log command to see results here.
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={cn(
        "bg-zinc-950 rounded-lg p-3 font-mono text-[11px] leading-relaxed overflow-y-auto custom-scrollbar max-h-96",
        className
      )}
    >
      {displayed.map((line, i) => {
        const clean = line.replace(ANSI_REGEX, "");
        const level = classifyLine(clean);
        return (
          <div key={i} className={cn("whitespace-pre-wrap break-all", LINE_COLORS[level])}>
            <span className="text-zinc-600 select-none mr-2 inline-block w-8 text-right">
              {i + 1}
            </span>
            {clean}
          </div>
        );
      })}
    </div>
  );
}
