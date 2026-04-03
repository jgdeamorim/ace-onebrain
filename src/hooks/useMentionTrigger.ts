import { useState, useEffect, useCallback } from "react";

interface MentionTriggerResult {
  isOpen: boolean;
  position: { x: number; y: number } | null;
  query: string;
  triggerIndex: number;
  close: () => void;
}

export function useMentionTrigger(text: string, trigger: string = "@"): MentionTriggerResult {
  const [isOpen, setIsOpen] = useState(false);
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  const [query, setQuery] = useState("");
  const [triggerIndex, setTriggerIndex] = useState(-1);

  const updatePosition = useCallback(() => {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return;

    const range = selection.getRangeAt(0);
    const rect = range.getBoundingClientRect();

    if (rect) {
      setPosition({
        x: rect.left,
        y: rect.top,
      });
    }
  }, []);

  const close = useCallback(() => {
    setIsOpen(false);
    setQuery("");
    setTriggerIndex(-1);
  }, []);

  useEffect(() => {
    const selection = window.getSelection();
    if (!selection || !selection.focusNode) {
      if (isOpen) close();
      return;
    }

    const focusNode = selection.focusNode;
    const focusOffset = selection.focusOffset;
    
    // We only care about text context near the cursor
    const content = focusNode.textContent || "";
    const textBeforeCursor = content.slice(0, focusOffset);
    
    const lastTriggerIndex = textBeforeCursor.lastIndexOf(trigger);
    
    if (lastTriggerIndex !== -1) {
      const textAfterTrigger = textBeforeCursor.slice(lastTriggerIndex + trigger.length);
      
      // If there's a space after the trigger or multiple triggers, we might want to close or handle it
      // For now, let's trigger if there's no space in the query
      if (!textAfterTrigger.includes(" ")) {
        setIsOpen(true);
        setQuery(textAfterTrigger);
        setTriggerIndex(lastTriggerIndex);
        updatePosition();
      } else {
        if (isOpen) close();
      }
    } else {
      if (isOpen) close();
    }
  }, [text, trigger, isOpen, close, updatePosition]);

  return {
    isOpen,
    position,
    query,
    triggerIndex,
    close,
  };
}
