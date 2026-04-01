import type React from "react";
import type { ReactNode } from "react";
import { FileEdit } from "lucide-react";
import {
  BrainCard,
  BrainCardHeader,
  BrainBadge,
  BrainFilePath,
  BrainDescription,
} from "./BrainCardPrimitives";
import { CustomTagState } from "./stateTypes";

interface BrainRenameProps {
  children?: ReactNode;
  node?: any;
  from?: string;
  to?: string;
}

export const BrainRename: React.FC<BrainRenameProps> = ({
  children,
  node,
  from: fromProp,
  to: toProp,
}) => {
  const from = fromProp || node?.properties?.from || "";
  const to = toProp || node?.properties?.to || "";
  const state = node?.properties?.state as CustomTagState;

  const fromFileName = from ? from.split("/").pop() : "";
  const toFileName = to ? to.split("/").pop() : "";

  const displayTitle =
    fromFileName && toFileName
      ? `${fromFileName} → ${toFileName}`
      : fromFileName || toFileName || "";

  return (
    <BrainCard accentColor="amber" state={state}>
      <BrainCardHeader icon={<FileEdit size={15} />} accentColor="amber">
        {displayTitle && (
          <span className="font-medium text-sm text-foreground truncate">
            {displayTitle}
          </span>
        )}
        <BrainBadge color="amber">Rename</BrainBadge>
      </BrainCardHeader>
      {from && <BrainFilePath path={`From: ${from}`} />}
      {to && <BrainFilePath path={`To: ${to}`} />}
      {children && <BrainDescription>{children}</BrainDescription>}
    </BrainCard>
  );
};
