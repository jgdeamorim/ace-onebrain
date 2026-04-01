import React, { useState } from "react";
import { CustomTagState } from "./stateTypes";
import { Database } from "lucide-react";
import {
  BrainCard,
  BrainCardHeader,
  BrainBadge,
  BrainExpandIcon,
  BrainStateIndicator,
  BrainCardContent,
} from "./BrainCardPrimitives";

interface BrainSupabaseProjectInfoProps {
  node: {
    properties: {
      state?: CustomTagState;
    };
  };
  children: React.ReactNode;
}

export function BrainSupabaseProjectInfo({
  node,
  children,
}: BrainSupabaseProjectInfoProps) {
  const [isContentVisible, setIsContentVisible] = useState(false);
  const { state } = node.properties;
  const isLoading = state === "pending";
  const isAborted = state === "aborted";
  const content = typeof children === "string" ? children : "";

  return (
    <BrainCard
      state={state}
      accentColor="teal"
      isExpanded={isContentVisible}
      onClick={() => setIsContentVisible(!isContentVisible)}
    >
      <BrainCardHeader icon={<Database size={15} />} accentColor="teal">
        <BrainBadge color="teal">Supabase Project Info</BrainBadge>
        {isLoading && (
          <BrainStateIndicator state="pending" pendingLabel="Fetching..." />
        )}
        {isAborted && (
          <BrainStateIndicator state="aborted" abortedLabel="Did not finish" />
        )}
        <div className="ml-auto">
          <BrainExpandIcon isExpanded={isContentVisible} />
        </div>
      </BrainCardHeader>
      <BrainCardContent isExpanded={isContentVisible}>
        {content && (
          <div className="p-3 text-xs font-mono whitespace-pre-wrap max-h-80 overflow-y-auto bg-muted/20 rounded-lg">
            {content}
          </div>
        )}
      </BrainCardContent>
    </BrainCard>
  );
}
