import React, { useDeferredValue, useMemo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { BrainWrite } from "./BrainWrite";
import { BrainRename } from "./BrainRename";
import { BrainCopy } from "./BrainCopy";
import { BrainDelete } from "./BrainDelete";
import { BrainAddDependency } from "./BrainAddDependency";
import { BrainExecuteSql } from "./BrainExecuteSql";
import { BrainLogs } from "./BrainLogs";
import { BrainGrep } from "./BrainGrep";
import { BrainAddIntegration } from "./BrainAddIntegration";
import { BrainEdit } from "./BrainEdit";
import { BrainSearchReplace } from "./BrainSearchReplace";
import { BrainCodebaseContext } from "./BrainCodebaseContext";
import { BrainThink } from "./BrainThink";
import { CodeHighlight } from "./CodeHighlight";
import { useAtomValue } from "jotai";
import { isStreamingByIdAtom, selectedChatIdAtom } from "@/atoms/chatAtoms";
import { CustomTagState } from "./stateTypes";
import { BrainOutput } from "./BrainOutput";
import { BrainProblemSummary } from "./BrainProblemSummary";
import { ipc } from "@/ipc/types";
import { BrainMcpToolCall } from "./BrainMcpToolCall";
import { BrainMcpToolResult } from "./BrainMcpToolResult";
import { BrainWebSearchResult } from "./BrainWebSearchResult";
import { BrainWebSearch } from "./BrainWebSearch";
import { BrainWebCrawl } from "./BrainWebCrawl";
import { BrainWebFetch } from "./BrainWebFetch";
import { BrainImageGeneration } from "./BrainImageGeneration";
import { BrainCodeSearchResult } from "./BrainCodeSearchResult";
import { BrainCodeSearch } from "./BrainCodeSearch";
import { BrainRead } from "./BrainRead";
import { BrainListFiles } from "./BrainListFiles";
import { BrainDatabaseSchema } from "./BrainDatabaseSchema";
import { BrainSupabaseTableSchema } from "./BrainSupabaseTableSchema";
import { BrainSupabaseProjectInfo } from "./BrainSupabaseProjectInfo";
import { BrainStatus } from "./BrainStatus";
import { BrainCompaction } from "./BrainCompaction";
import { BrainStepLimit } from "./BrainStepLimit";
import { BrainSkillLoaded } from "./BrainSkillLoaded";
import { BrainKiCreated, BrainKiRetrieved } from "./BrainKnowledgeItem";
import { mapActionToButton } from "./ChatInput";
import { SuggestedAction } from "@/lib/schemas";
import { FixAllErrorsButton } from "./FixAllErrorsButton";
import { unescapeXmlAttr, unescapeXmlContent } from "../../../shared/xmlEscape";

const BRAIN_CUSTOM_TAGS = [
  "brain-write",
  "brain-rename",
  "brain-delete",
  "brain-add-dependency",
  "brain-execute-sql",
  "brain-read-logs",
  "brain-add-integration",
  "brain-output",
  "brain-problem-report",
  "brain-chat-summary",
  "brain-edit",
  "brain-grep",
  "brain-search-replace",
  "brain-codebase-context",
  "brain-web-search-result",
  "brain-web-search",
  "brain-web-crawl",
  "brain-web-fetch",
  "brain-code-search-result",
  "brain-code-search",
  "brain-read",
  "think",
  "brain-command",
  "brain-mcp-tool-call",
  "brain-mcp-tool-result",
  "brain-list-files",
  "brain-database-schema",
  "brain-supabase-table-schema",
  "brain-supabase-project-info",
  "brain-status",
  "brain-compaction",
  "brain-copy",
  "brain-image-generation",
  // Step limit notification
  "brain-step-limit",
  // ADR-002: Skills
  "brain-skill-loaded",
  // ADR-003: Knowledge Items
  "brain-ki-created",
  "brain-ki-retrieved",
];

interface BrainMarkdownParserProps {
  content: string;
}

type CustomTagInfo = {
  tag: string;
  attributes: Record<string, string>;
  content: string;
  fullMatch: string;
  inProgress?: boolean;
};

type ContentPiece =
  | { type: "markdown"; content: string }
  | { type: "custom-tag"; tagInfo: CustomTagInfo };

const customLink = ({
  node: _node,
  ...props
}: {
  node?: any;
  [key: string]: any;
}) => (
  <a
    {...props}
    onClick={(e) => {
      const url = props.href;
      if (url) {
        e.preventDefault();
        ipc.system.openExternalUrl(url);
      }
    }}
  />
);

export const VanillaMarkdownParser = ({ content }: { content: string }) => {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        code: CodeHighlight,
        a: customLink,
      }}
    >
      {content}
    </ReactMarkdown>
  );
};

/**
 * Custom component to parse markdown content with OneBrain-specific tags
 */
export const BrainMarkdownParser: React.FC<BrainMarkdownParserProps> = ({
  content,
}) => {
  const chatId = useAtomValue(selectedChatIdAtom);
  const isStreaming = useAtomValue(isStreamingByIdAtom).get(chatId!) ?? false;
  const deferredContent = useDeferredValue(content);
  const contentToParse = isStreaming ? deferredContent : content;

  // Extract content pieces (markdown and custom tags)
  const contentPieces = useMemo(() => {
    return parseCustomTags(contentToParse);
  }, [contentToParse]);

  // Extract error messages and track positions
  const { errorMessages, lastErrorIndex, errorCount } = useMemo(() => {
    const errors: string[] = [];
    let lastIndex = -1;
    let count = 0;

    contentPieces.forEach((piece, index) => {
      if (
        piece.type === "custom-tag" &&
        piece.tagInfo.tag === "brain-output" &&
        piece.tagInfo.attributes.type === "error"
      ) {
        const errorMessage = piece.tagInfo.attributes.message;
        if (errorMessage?.trim()) {
          errors.push(errorMessage.trim());
          count++;
          lastIndex = index;
        }
      }
    });

    return {
      errorMessages: errors,
      lastErrorIndex: lastIndex,
      errorCount: count,
    };
  }, [contentPieces]);

  return (
    <>
      {contentPieces.map((piece, index) => (
        <React.Fragment key={index}>
          {piece.type === "markdown"
            ? piece.content && (
                <ReactMarkdown
                  remarkPlugins={[remarkGfm]}
                  components={{
                    code: CodeHighlight,
                    a: customLink,
                  }}
                >
                  {piece.content}
                </ReactMarkdown>
              )
            : renderCustomTag(piece.tagInfo, { isStreaming })}
          {index === lastErrorIndex &&
            errorCount > 1 &&
            !isStreaming &&
            chatId && (
              <div className="mt-3 w-full flex">
                <FixAllErrorsButton
                  errorMessages={errorMessages}
                  chatId={chatId}
                />
              </div>
            )}
        </React.Fragment>
      ))}
    </>
  );
};

/**
 * Pre-process content to handle unclosed custom tags
 * Adds closing tags at the end of the content for any unclosed custom tags
 * Assumes the opening tags are complete and valid
 * Returns the processed content and a map of in-progress tags
 */
function preprocessUnclosedTags(content: string): {
  processedContent: string;
  inProgressTags: Map<string, Set<number>>;
} {
  let processedContent = content;
  // Map to track which tags are in progress and their positions
  const inProgressTags = new Map<string, Set<number>>();

  // For each tag type, check if there are unclosed tags
  for (const tagName of BRAIN_CUSTOM_TAGS) {
    // Count opening and closing tags
    const openTagPattern = new RegExp(`<${tagName}(?:\\s[^>]*)?>`, "g");
    const closeTagPattern = new RegExp(`</${tagName}>`, "g");

    // Track the positions of opening tags
    const openingMatches: RegExpExecArray[] = [];
    let match;

    // Reset regex lastIndex to start from the beginning
    openTagPattern.lastIndex = 0;

    while ((match = openTagPattern.exec(processedContent)) !== null) {
      openingMatches.push({ ...match });
    }

    const openCount = openingMatches.length;
    const closeCount = (processedContent.match(closeTagPattern) || []).length;

    // If we have more opening than closing tags
    const missingCloseTags = openCount - closeCount;
    if (missingCloseTags > 0) {
      // Add the required number of closing tags at the end
      processedContent += Array(missingCloseTags)
        .fill(`</${tagName}>`)
        .join("");

      // Mark the last N tags as in progress where N is the number of missing closing tags
      const inProgressIndexes = new Set<number>();
      const startIndex = openCount - missingCloseTags;
      for (let i = startIndex; i < openCount; i++) {
        inProgressIndexes.add(openingMatches[i].index);
      }
      inProgressTags.set(tagName, inProgressIndexes);
    }
  }

  return { processedContent, inProgressTags };
}

/**
 * Parse the content to extract custom tags and markdown sections into a unified array
 */
function parseCustomTags(content: string): ContentPiece[] {
  const { processedContent, inProgressTags } = preprocessUnclosedTags(content);

  const tagPattern = new RegExp(
    `<(${BRAIN_CUSTOM_TAGS.join("|")})\\s*([^>]*)>(.*?)<\\/\\1>`,
    "gs",
  );

  const contentPieces: ContentPiece[] = [];
  let lastIndex = 0;
  let match;

  // Find all custom tags
  while ((match = tagPattern.exec(processedContent)) !== null) {
    const [fullMatch, tag, attributesStr, tagContent] = match;
    const startIndex = match.index;

    // Add the markdown content before this tag
    if (startIndex > lastIndex) {
      contentPieces.push({
        type: "markdown",
        content: processedContent.substring(lastIndex, startIndex),
      });
    }

    // Parse attributes and unescape values
    const attributes: Record<string, string> = {};
    const attrPattern = /([\w-]+)="([^"]*)"/g;
    let attrMatch;
    while ((attrMatch = attrPattern.exec(attributesStr)) !== null) {
      attributes[attrMatch[1]] = unescapeXmlAttr(attrMatch[2]);
    }

    // Check if this tag was marked as in progress
    const tagInProgressSet = inProgressTags.get(tag);
    const isInProgress = tagInProgressSet?.has(startIndex);

    // Add the tag info with unescaped content
    contentPieces.push({
      type: "custom-tag",
      tagInfo: {
        tag,
        attributes,
        content: unescapeXmlContent(tagContent),
        fullMatch,
        inProgress: isInProgress || false,
      },
    });

    lastIndex = startIndex + fullMatch.length;
  }

  // Add the remaining markdown content
  if (lastIndex < processedContent.length) {
    contentPieces.push({
      type: "markdown",
      content: processedContent.substring(lastIndex),
    });
  }

  return contentPieces;
}

function getState({
  isStreaming,
  inProgress,
}: {
  isStreaming?: boolean;
  inProgress?: boolean;
}): CustomTagState {
  if (!inProgress) {
    return "finished";
  }
  return isStreaming ? "pending" : "aborted";
}

/**
 * Render a custom tag based on its type
 */
function renderCustomTag(
  tagInfo: CustomTagInfo,
  { isStreaming }: { isStreaming: boolean },
): React.ReactNode {
  const { tag, attributes, content, inProgress } = tagInfo;

  switch (tag) {
    case "brain-read":
      return (
        <BrainRead
          node={{
            properties: {
              path: attributes.path || "",
              startLine: attributes.start_line || "",
              endLine: attributes.end_line || "",
            },
          }}
        >
          {content}
        </BrainRead>
      );
    case "brain-web-search":
      return (
        <BrainWebSearch
          node={{
            properties: {
              query: attributes.query || "",
              state: getState({ isStreaming, inProgress }),
            },
          }}
        >
          {content}
        </BrainWebSearch>
      );
    case "brain-web-crawl":
      return (
        <BrainWebCrawl
          node={{
            properties: {},
          }}
        >
          {content}
        </BrainWebCrawl>
      );
    case "brain-web-fetch":
      return (
        <BrainWebFetch
          node={{
            properties: {
              state: getState({ isStreaming, inProgress }),
            },
          }}
        >
          {content}
        </BrainWebFetch>
      );
    case "brain-code-search":
      return (
        <BrainCodeSearch
          node={{
            properties: {
              query: attributes.query || "",
              state: getState({ isStreaming, inProgress }),
            },
          }}
        >
          {content}
        </BrainCodeSearch>
      );
    case "brain-code-search-result":
      return (
        <BrainCodeSearchResult
          node={{
            properties: {},
          }}
        >
          {content}
        </BrainCodeSearchResult>
      );
    case "brain-web-search-result":
      return (
        <BrainWebSearchResult
          node={{
            properties: {
              state: getState({ isStreaming, inProgress }),
            },
          }}
        >
          {content}
        </BrainWebSearchResult>
      );
    case "think":
      return (
        <BrainThink
          node={{
            properties: {
              state: getState({ isStreaming, inProgress }),
            },
          }}
        >
          {content}
        </BrainThink>
      );
    case "brain-write":
      return (
        <BrainWrite
          node={{
            properties: {
              path: attributes.path || "",
              description: attributes.description || "",
              state: getState({ isStreaming, inProgress }),
            },
          }}
        >
          {content}
        </BrainWrite>
      );

    case "brain-rename":
      return (
        <BrainRename
          node={{
            properties: {
              from: attributes.from || "",
              to: attributes.to || "",
            },
          }}
        >
          {content}
        </BrainRename>
      );

    case "brain-copy":
      return (
        <BrainCopy
          node={{
            properties: {
              from: attributes.from || "",
              to: attributes.to || "",
              description: attributes.description || "",
              state: getState({ isStreaming, inProgress }),
            },
          }}
        >
          {content}
        </BrainCopy>
      );

    case "brain-delete":
      return (
        <BrainDelete
          node={{
            properties: {
              path: attributes.path || "",
            },
          }}
        >
          {content}
        </BrainDelete>
      );

    case "brain-add-dependency":
      return (
        <BrainAddDependency
          node={{
            properties: {
              packages: attributes.packages || "",
            },
          }}
        >
          {content}
        </BrainAddDependency>
      );

    case "brain-execute-sql":
      return (
        <BrainExecuteSql
          node={{
            properties: {
              state: getState({ isStreaming, inProgress }),
              description: attributes.description || "",
            },
          }}
        >
          {content}
        </BrainExecuteSql>
      );

    case "brain-read-logs":
      return (
        <BrainLogs
          node={{
            properties: {
              state: getState({ isStreaming, inProgress }),
              time: attributes.time || "",
              type: attributes.type || "",
              level: attributes.level || "",
              count: attributes.count || "",
            },
          }}
        >
          {content}
        </BrainLogs>
      );

    case "brain-grep":
      return (
        <BrainGrep
          node={{
            properties: {
              state: getState({ isStreaming, inProgress }),
              query: attributes.query || "",
              include: attributes.include || "",
              exclude: attributes.exclude || "",
              "case-sensitive": attributes["case-sensitive"] || "",
              count: attributes.count || "",
              total: attributes.total || "",
              truncated: attributes.truncated || "",
            },
          }}
        >
          {content}
        </BrainGrep>
      );

    case "brain-add-integration":
      return (
        <BrainAddIntegration
          node={{
            properties: {
              provider: attributes.provider || "",
            },
          }}
        >
          {content}
        </BrainAddIntegration>
      );

    case "brain-edit":
      return (
        <BrainEdit
          node={{
            properties: {
              path: attributes.path || "",
              description: attributes.description || "",
              state: getState({ isStreaming, inProgress }),
            },
          }}
        >
          {content}
        </BrainEdit>
      );

    case "brain-search-replace":
      return (
        <BrainSearchReplace
          node={{
            properties: {
              path: attributes.path || "",
              description: attributes.description || "",
              state: getState({ isStreaming, inProgress }),
            },
          }}
        >
          {content}
        </BrainSearchReplace>
      );

    case "brain-codebase-context":
      return (
        <BrainCodebaseContext
          node={{
            properties: {
              files: attributes.files || "",
              state: getState({ isStreaming, inProgress }),
            },
          }}
        >
          {content}
        </BrainCodebaseContext>
      );

    case "brain-mcp-tool-call":
      return (
        <BrainMcpToolCall
          node={{
            properties: {
              serverName: attributes.server || "",
              toolName: attributes.tool || "",
            },
          }}
        >
          {content}
        </BrainMcpToolCall>
      );

    case "brain-mcp-tool-result":
      return (
        <BrainMcpToolResult
          node={{
            properties: {
              serverName: attributes.server || "",
              toolName: attributes.tool || "",
            },
          }}
        >
          {content}
        </BrainMcpToolResult>
      );

    case "brain-output":
      return (
        <BrainOutput
          type={attributes.type as "warning" | "error"}
          message={attributes.message}
        >
          {content}
        </BrainOutput>
      );

    case "brain-problem-report":
      return (
        <BrainProblemSummary summary={attributes.summary}>
          {content}
        </BrainProblemSummary>
      );

    case "brain-chat-summary":
      // Don't render anything for brain-chat-summary
      return null;

    case "brain-command":
      if (attributes.type) {
        const action = {
          id: attributes.type,
        } as SuggestedAction;
        return <>{mapActionToButton(action)}</>;
      }
      return null;

    case "brain-list-files":
      return (
        <BrainListFiles
          node={{
            properties: {
              directory: attributes.directory || "",
              recursive: attributes.recursive || "",
              include_hidden: attributes.include_hidden || "",
              state: getState({ isStreaming, inProgress }),
            },
          }}
        >
          {content}
        </BrainListFiles>
      );

    case "brain-database-schema":
      return (
        <BrainDatabaseSchema
          node={{
            properties: {
              state: getState({ isStreaming, inProgress }),
            },
          }}
        >
          {content}
        </BrainDatabaseSchema>
      );

    case "brain-supabase-table-schema":
      return (
        <BrainSupabaseTableSchema
          node={{
            properties: {
              table: attributes.table || "",
              state: getState({ isStreaming, inProgress }),
            },
          }}
        >
          {content}
        </BrainSupabaseTableSchema>
      );

    case "brain-supabase-project-info":
      return (
        <BrainSupabaseProjectInfo
          node={{
            properties: {
              state: getState({ isStreaming, inProgress }),
            },
          }}
        >
          {content}
        </BrainSupabaseProjectInfo>
      );

    case "brain-image-generation":
      return (
        <BrainImageGeneration
          node={{
            properties: {
              prompt: attributes.prompt || "",
              path: attributes.path || "",
              state: getState({ isStreaming, inProgress }),
            },
          }}
        >
          {content}
        </BrainImageGeneration>
      );

    case "brain-status":
      return (
        <BrainStatus
          node={{
            properties: {
              title: attributes.title || "Processing...",
              state: getState({ isStreaming, inProgress }),
            },
          }}
        >
          {content}
        </BrainStatus>
      );

    case "brain-compaction":
      return (
        <BrainCompaction
          node={{
            properties: {
              title: attributes.title || "Compacting conversation",
              state: getState({ isStreaming, inProgress }),
            },
          }}
        >
          {content}
        </BrainCompaction>
      );

    case "brain-step-limit":
      return (
        <BrainStepLimit
          node={{
            properties: {
              steps: attributes.steps,
              limit: attributes.limit,
              state: getState({ isStreaming, inProgress }),
            },
          }}
        >
          {content}
        </BrainStepLimit>
      );

    case "brain-skill-loaded":
      return (
        <BrainSkillLoaded
          node={{
            properties: {
              name: attributes.name || "",
              status: attributes.status || "loaded",
            },
          }}
        >
          {content}
        </BrainSkillLoaded>
      );

    case "brain-ki-created":
      return (
        <BrainKiCreated
          node={{
            properties: {
              id: attributes.id || "",
              title: attributes.title || "",
              status: attributes.status || "saved",
            },
          }}
        />
      );

    case "brain-ki-retrieved":
      return (
        <BrainKiRetrieved
          node={{
            properties: {
              query: attributes.query || "",
              count: attributes.count || "0",
              status: attributes.status || "done",
            },
          }}
        >
          {content}
        </BrainKiRetrieved>
      );

    default:
      return null;
  }
}
