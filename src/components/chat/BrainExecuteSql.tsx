import type React from "react";
import type { ReactNode } from "react";
import { useState } from "react";
import { Database } from "lucide-react";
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

interface BrainExecuteSqlProps {
  children?: ReactNode;
  node?: any;
  description?: string;
}

export const BrainExecuteSql: React.FC<BrainExecuteSqlProps> = ({
  children,
  node,
  description,
}) => {
  const [isContentVisible, setIsContentVisible] = useState(false);
  const state = node?.properties?.state as CustomTagState;
  const inProgress = state === "pending";
  const aborted = state === "aborted";
  const queryDescription = description || node?.properties?.description;

  return (
    <BrainCard
      state={state}
      accentColor="teal"
      isExpanded={isContentVisible}
      onClick={() => setIsContentVisible(!isContentVisible)}
    >
      <BrainCardHeader icon={<Database size={15} />} accentColor="teal">
        <BrainBadge color="teal">SQL</BrainBadge>
        {queryDescription && (
          <span className="font-medium text-sm text-foreground truncate">
            {queryDescription}
          </span>
        )}
        {inProgress && (
          <BrainStateIndicator state="pending" pendingLabel="Executing..." />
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
          <CodeHighlight className="language-sql">{children}</CodeHighlight>
        </div>
      </BrainCardContent>
    </BrainCard>
  );
};
