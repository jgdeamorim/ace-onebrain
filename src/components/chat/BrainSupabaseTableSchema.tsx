import React, { useState } from "react";
import { CustomTagState } from "./stateTypes";
import { Table2 } from "lucide-react";
import {
  BrainCard,
  BrainCardHeader,
  BrainBadge,
  BrainExpandIcon,
  BrainStateIndicator,
  BrainCardContent,
} from "./BrainCardPrimitives";

interface BrainSupabaseTableSchemaProps {
  node: {
    properties: {
      table?: string;
      state?: CustomTagState;
    };
  };
  children: React.ReactNode;
}

export function BrainSupabaseTableSchema({
  node,
  children,
}: BrainSupabaseTableSchemaProps) {
  const [isContentVisible, setIsContentVisible] = useState(false);
  const { table, state } = node.properties;
  const isLoading = state === "pending";
  const isAborted = state === "aborted";
  const content = typeof children === "string" ? children : "";

  return (
    <BrainCard
      state={state}
      accentColor="teal"
      onClick={() => setIsContentVisible(!isContentVisible)}
      isExpanded={isContentVisible}
    >
      <BrainCardHeader icon={<Table2 size={15} />} accentColor="teal">
        <BrainBadge color="teal">
          {table ? "Table Schema" : "Supabase Table Schema"}
        </BrainBadge>
        {table && (
          <span className="font-medium text-sm text-foreground truncate">
            {table}
          </span>
        )}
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
