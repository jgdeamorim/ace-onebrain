import type React from "react";
import type { ReactNode } from "react";
import { Trash2 } from "lucide-react";
import {
  BrainCard,
  BrainCardHeader,
  BrainBadge,
  BrainFilePath,
  BrainDescription,
} from "./BrainCardPrimitives";
import { CustomTagState } from "./stateTypes";

interface BrainDeleteProps {
  children?: ReactNode;
  node?: any;
  path?: string;
}

export const BrainDelete: React.FC<BrainDeleteProps> = ({
  children,
  node,
  path: pathProp,
}) => {
  const path = pathProp || node?.properties?.path || "";
  const state = node?.properties?.state as CustomTagState;
  const fileName = path ? path.split("/").pop() : "";

  return (
    <BrainCard accentColor="red" state={state}>
      <BrainCardHeader icon={<Trash2 size={15} />} accentColor="red">
        {fileName && (
          <span className="font-medium text-sm text-foreground truncate">
            {fileName}
          </span>
        )}
        <BrainBadge color="red">Delete</BrainBadge>
      </BrainCardHeader>
      <BrainFilePath path={path} />
      {children && <BrainDescription>{children}</BrainDescription>}
    </BrainCard>
  );
};
