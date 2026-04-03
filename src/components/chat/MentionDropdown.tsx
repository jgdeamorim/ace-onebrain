import * as React from "react";
import {
  FileText,
  Folder,
  Globe,
  Plus,
} from "lucide-react";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { useEffect, useState } from "react";

interface MentionDropdownProps {
  onSelect: (value: string) => void;
  search: string;
  position: { x: number; y: number } | null;
  onClose: () => void;
}

const MOCK_FILES = [
  "src/lib/schemas.ts",
  "src/pages/settings.tsx",
  "src/router.ts",
  "package.json",
  "src/components/chat/ChatInput.tsx",
  "src/pro/main/ipc/handlers/local_agent/ooda_engine.ts",
];

const MOCK_FOLDERS = [
  "src/lib",
  "src/components/chat",
  "src/pro/main",
  "src/hooks",
];

export function MentionDropdown({
  onSelect,
  search,
  position,
  onClose,
}: MentionDropdownProps) {
  const [activeSearch, setActiveSearch] = useState(search);

  useEffect(() => {
    setActiveSearch(search);
  }, [search]);

  if (!position) return null;

  return (
    <div
      className="fixed z-50 w-80 rounded-md border border-border bg-popover text-popover-foreground shadow-md outline-none"
      style={{
        left: Math.max(0, position.x),
        top: position.y - 12, // 12px above cursor center
        transform: "translateY(-100%)", // Move up from the trigger point
      }}
    >
      <Command className="rounded-lg border-none" onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}>
        <CommandInput 
          placeholder="Search items..." 
          value={activeSearch}
          onValueChange={setActiveSearch}
          className="h-9 px-3"
          autoFocus
        />
        <CommandList className="max-h-64 overflow-y-auto">
          <CommandEmpty>No results found.</CommandEmpty>
          
          <CommandGroup heading="Types">
            <CommandItem
              onSelect={() => onSelect("@file:")}
              className="px-3"
            >
              <FileText className="mr-2 h-4 w-4" />
              <span>@file</span>
              <span className="ml-auto text-xs text-muted-foreground">Select File</span>
            </CommandItem>
            <CommandItem
              onSelect={() => onSelect("@folder:")}
              className="px-3"
            >
              <Folder className="mr-2 h-4 w-4" />
              <span>@folder</span>
              <span className="ml-auto text-xs text-muted-foreground">Select Folder</span>
            </CommandItem>
            <CommandItem
              onSelect={() => onSelect("@url:")}
              className="px-3"
            >
              <Globe className="mr-2 h-4 w-4" />
              <span>@url</span>
              <span className="ml-auto text-xs text-muted-foreground">Insert URL</span>
            </CommandItem>
          </CommandGroup>

          <CommandGroup heading="Files">
            {MOCK_FILES.map((file) => (
              <CommandItem
                key={file}
                onSelect={() => onSelect(`@file:${file}`)}
                className="px-3"
              >
                <FileText className="mr-2 h-4 w-4" />
                <span className="truncate">{file}</span>
              </CommandItem>
            ))}
          </CommandGroup>

          <CommandGroup heading="Folders">
            {MOCK_FOLDERS.map((folder) => (
              <CommandItem
                key={folder}
                onSelect={() => onSelect(`@folder:${folder}`)}
                className="px-3"
              >
                <Folder className="mr-2 h-4 w-4" />
                <span className="truncate">{folder}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </Command>
    </div>
  );
}
