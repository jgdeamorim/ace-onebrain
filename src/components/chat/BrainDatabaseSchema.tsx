import React from "react";
import { CustomTagState } from "./stateTypes";
import { Database } from "lucide-react";
import {
  BrainCard,
  BrainCardHeader,
  BrainBadge,
  BrainStateIndicator,
} from "./BrainCardPrimitives";

interface BrainDatabaseSchemaProps {
  node: {
    properties: {
      state?: CustomTagState;
    };
  };
  children: React.ReactNode;
}

export function BrainDatabaseSchema({
  node,
  children,
}: BrainDatabaseSchemaProps) {
  const { state } = node.properties;
  const isLoading = state === "pending";
  const content = typeof children === "string" ? children : "";

  return (
    <BrainCard state={state} accentColor="teal">
      <BrainCardHeader icon={<Database size={15} />} accentColor="teal">
        <BrainBadge color="teal">Database Schema</BrainBadge>
        {isLoading && <BrainStateIndicator state="pending" />}
      </BrainCardHeader>
      {content && (
        <div className="px-3 pb-3">
          <div className="p-3 text-xs font-mono whitespace-pre-wrap max-h-60 overflow-y-auto bg-muted/20 rounded-lg">
            {content}
          </div>
        </div>
      )}
    </BrainCard>
  );
}
