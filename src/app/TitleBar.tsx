import { useAtom, useAtomValue } from "jotai";
import { selectedAppIdAtom } from "@/atoms/appAtoms";
import { useLoadApps } from "@/hooks/useLoadApps";
import { useRouter } from "@tanstack/react-router";
import { useSettings } from "@/hooks/useSettings";
import { Button } from "@/components/ui/button";
// @ts-ignore
import logo from "../../assets/logo.svg";
import { providerSettingsRoute } from "@/routes/settings/providers/$provider";
import { cn } from "@/lib/utils";
import { useDeepLink } from "@/contexts/DeepLinkContext";
import { useCallback, useEffect, useState } from "react";
import { useTheme } from "@/contexts/ThemeContext";
import { ipc } from "@/ipc/types";
import { useSystemPlatform } from "@/hooks/useSystemPlatform";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ChatTabs } from "@/components/chat/ChatTabs";
import { selectedChatIdAtom } from "@/atoms/chatAtoms";
import { Wrench, Cog, Trash2 } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useRunApp } from "@/hooks/useRunApp";
import { showError, showSuccess } from "@/lib/toast";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/queryKeys";
import { useTranslation } from "react-i18next";

export const TitleBar = () => {
  const [selectedAppId] = useAtom(selectedAppIdAtom);
  const selectedChatId = useAtomValue(selectedChatIdAtom);
  const { apps } = useLoadApps();
  const { navigate } = useRouter();
  const { settings, refreshSettings } = useSettings();
  const queryClient = useQueryClient();
  const platform = useSystemPlatform();
  const showWindowControls = platform !== null && platform !== "darwin";

  const { lastDeepLink, clearLastDeepLink } = useDeepLink();
  useEffect(() => {
    const handleDeepLink = async () => {
      if (lastDeepLink?.type === "brain-pro-return") {
        await refreshSettings();
        // Refetch user budget when key is set via deep link
        queryClient.invalidateQueries({ queryKey: queryKeys.userBudget.info });
        clearLastDeepLink();
      }
    };
    handleDeepLink();
  }, [lastDeepLink?.timestamp]);

  // Get selected app name
  const selectedApp = apps.find((app) => app.id === selectedAppId);
  const displayText = selectedApp
    ? `App: ${selectedApp.name}`
    : "(no app selected)";

  const handleAppClick = () => {
    if (selectedApp) {
      navigate({ to: "/app-details", search: { appId: selectedApp.id } });
    }
  };

  return (
    <>
      <div className="@container z-11 w-full h-[30px] bg-(--sidebar) absolute top-0 left-0 app-region-drag flex items-center" data-tauri-drag-region>
        <div className={`${showWindowControls ? "pl-2" : "pl-18"}`}></div>

        <img src={logo} alt="OneBrain Logo" className="w-6 h-6 mr-0.5 ml-2" />
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                data-testid="title-bar-app-name-button"
                variant="outline"
                size="sm"
                className={`hidden @2xl:block no-app-region-drag text-xs max-w-38 truncate font-medium ${
                  selectedApp ? "cursor-pointer" : ""
                }`}
                onClick={handleAppClick}
              />
            }
          >
            {displayText}
          </TooltipTrigger>
          <TooltipContent>
            {selectedApp ? selectedApp.name : "No app selected"}
          </TooltipContent>
        </Tooltip>

        <div className="flex-1 min-w-0 overflow-hidden no-app-region-drag">
          <ChatTabs selectedChatId={selectedChatId} />
        </div>

        <TitleBarActions />

        {showWindowControls && <WindowsControls />}
      </div>
    </>
  );
};

function WindowsControls() {
  const { isDarkMode } = useTheme();
  const [isMaximized, setIsMaximized] = useState(false);
  const fg = isDarkMode ? "#cccccc" : "#616161";

  useEffect(() => {
    const win = getCurrentWindow();
    win.isMaximized().then(setIsMaximized);
    const unlisten = win.onResized(() => {
      win.isMaximized().then(setIsMaximized);
    });
    return () => { unlisten.then(fn => fn()); };
  }, []);

  const minimize = () => getCurrentWindow().minimize();
  const toggleMaximize = () => getCurrentWindow().toggleMaximize();
  const close = () => getCurrentWindow().close();

  return (
    <div className="flex no-app-region-drag h-full">
      {/* Minimize */}
      <button
        className="w-[46px] h-full flex items-center justify-center hover:bg-[rgba(128,128,128,0.2)] transition-colors"
        onClick={minimize}
        aria-label="Minimize"
      >
        <svg width="11" height="11" viewBox="0 0 11 11" fill="none">
          <path d="M11,4.399 L0,4.399 L0,5.449 L11,5.449 Z" fill={fg} />
        </svg>
      </button>

      {/* Maximize / Restore */}
      <button
        className="w-[46px] h-full flex items-center justify-center hover:bg-[rgba(128,128,128,0.2)] transition-colors"
        onClick={toggleMaximize}
        aria-label={isMaximized ? "Restore" : "Maximize"}
      >
        {isMaximized ? (
          <svg width="11" height="11" viewBox="0 0 11 11" fill="none">
            <path d="M3,1 L3,0 L11,0 L11,8 L10,8 L10,1 Z" fill={fg} />
            <rect x="0" y="2" width="9" height="9" stroke={fg} strokeWidth="1" fill="none" />
          </svg>
        ) : (
          <svg width="11" height="11" viewBox="0 0 11 11" fill="none">
            <rect x="0.5" y="0.5" width="10" height="10" stroke={fg} strokeWidth="1" fill="none" />
          </svg>
        )}
      </button>

      {/* Close */}
      <button
        className="w-[46px] h-full flex items-center justify-center hover:bg-[#c42b1c] group transition-colors"
        onClick={close}
        aria-label="Close"
      >
        <svg width="11" height="11" viewBox="0 0 11 11" fill="none">
          <path
            d="M6.279,5.5 L11,10.221 L10.221,11 L5.5,6.279 L0.779,11 L0,10.221 L4.721,5.5 L0,0.779 L0.779,0 L5.5,4.721 L10.221,0 L11,0.779 Z"
            fill={fg}
            className="group-hover:fill-white"
          />
        </svg>
      </button>
    </div>
  );
}

function TitleBarActions() {
  const { t } = useTranslation("home");
  const selectedAppId = useAtomValue(selectedAppIdAtom);
  const { restartApp, refreshAppIframe } = useRunApp();

  const onCleanRestart = useCallback(() => {
    restartApp({ removeNodeModules: true });
  }, [restartApp]);

  const useClearSessionData = () => {
    return useMutation({
      mutationFn: () => {
        return ipc.system.clearSessionData();
      },
      onSuccess: async () => {
        await refreshAppIframe();
        showSuccess("Preview data cleared");
      },
      onError: (error) => {
        showError(`Error clearing preview data: ${error}`);
      },
    });
  };

  const { mutate: clearSessionData } = useClearSessionData();

  const onClearSessionData = useCallback(() => {
    clearSessionData();
  }, [clearSessionData]);

  return (
    <div
      className="flex items-center gap-0.5 no-app-region-drag mr-2"
      style={{ visibility: selectedAppId ? "visible" : "hidden" }}
    >
      <DropdownMenu>
        <DropdownMenuTrigger
          data-testid="preview-more-options-button"
          className="flex items-center justify-center w-8 h-8 rounded-md text-sm hover:bg-sidebar-accent transition-colors"
        >
          <Wrench size={16} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuItem onClick={onCleanRestart}>
            <Cog size={16} />
            <div className="flex flex-col">
              <span>{t("preview.rebuild")}</span>
              <span className="text-xs text-muted-foreground">
                {t("preview.rebuildDescription")}
              </span>
            </div>
          </DropdownMenuItem>
          <DropdownMenuItem onClick={onClearSessionData}>
            <Trash2 size={16} />
            <div className="flex flex-col">
              <span>{t("preview.clearCache")}</span>
              <span className="text-xs text-muted-foreground">
                {t("preview.clearCacheDescription")}
              </span>
            </div>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

