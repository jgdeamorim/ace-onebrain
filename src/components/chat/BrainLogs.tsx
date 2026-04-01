import type React from "react";
import type { ReactNode } from "react";
import { useState } from "react";
import { FileText } from "lucide-react";
import { CodeHighlight } from "./CodeHighlight";
import { CustomTagState } from "./stateTypes";
import {
  BrainCard,
  BrainCardHeader,
  BrainBadge,
  BrainExpandIcon,
  BrainStateIndicator,
  BrainCardContent,
} from "./BrainCardPrimitives";

interface BrainLogsProps {
  children?: ReactNode;
  node?: any;
}

export const BrainLogs: React.FC<BrainLogsProps> = ({ children, node }) => {
  const [isContentVisible, setIsContentVisible] = useState(false);

  const state = node?.properties?.state as CustomTagState;
  const inProgress = state === "pending";
  const aborted = state === "aborted";

  const logCount = node?.properties?.count || "";
  const hasResults = !!logCount;

  const logType = node?.properties?.type || "all";
  const logLevel = node?.properties?.level || "all";
  const filters: string[] = [];
  if (logType !== "all") filters.push(`type: ${logType}`);
  if (logLevel !== "all") filters.push(`level: ${logLevel}`);
  const filterDesc = filters.length > 0 ? ` (${filters.join(", ")})` : "";

  const displayText = `Reading ${hasResults ? `${logCount} ` : ""}logs${filterDesc}`;

  return (
    <BrainCard
      state={state}
      accentColor="slate"
      isExpanded={isContentVisible}
      onClick={() => setIsContentVisible(!isContentVisible)}
    >
      <BrainCardHeader icon={<FileText size={15} />} accentColor="slate">
        <BrainBadge color="slate">LOGS</BrainBadge>
        <span className="font-medium text-sm text-foreground truncate">
          {displayText}
        </span>
        {inProgress && (
          <BrainStateIndicator state="pending" pendingLabel="Reading..." />
        )}
        {aborted && (
          <BrainStateIndicator state="aborted" abortedLabel="Did not finish" />
        )}
        <div className="ml-auto">
          <BrainExpandIcon isExpanded={isContentVisible} />
        </div>
      </BrainCardHeader>
      <BrainCardContent isExpanded={isContentVisible}>
        <div className="text-xs">
          <CodeHighlight className="language-log">{children}</CodeHighlight>
        </div>
      </BrainCardContent>
    </BrainCard>
  );
};
