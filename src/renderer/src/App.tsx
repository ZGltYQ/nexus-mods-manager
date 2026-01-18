import { Routes, Route } from "react-router-dom";
import { useEffect, useRef } from "react";
import { useAppDispatch, useAppSelector } from "./store/hooks";
import { loadSettings } from "./store/slices/settingsSlice";
import { detectGames } from "./store/slices/gamesSlice";
import { addToast } from "./store/slices/toastSlice";
import { checkAuth } from "./store/slices/authSlice";
import {
  loadDownloads,
  updateProgress,
  downloadComplete,
  downloadError,
} from "./store/slices/downloadsSlice";
import { modInstalled, loadModsForGame } from "./store/slices/modsSlice";
import MainLayout from "./components/layout/MainLayout";
import DashboardPage from "./pages/DashboardPage";
import GamesPage from "./pages/GamesPage";
import ModsPage from "./pages/ModsPage";
import DownloadsPage from "./pages/DownloadsPage";
import SettingsPage from "./pages/SettingsPage";
import type {
  NxmModLink,
  NxmCollectionLink,
  CollectionInfo,
  CollectionInstallProgress,
  FomodConfig,
} from "@shared/types";
import { useState } from "react";
import CollectionInstallModal from "./components/modals/CollectionInstallModal";
import FomodOptionsModal from "./components/modals/FomodOptionsModal";

function App(): JSX.Element {
  const dispatch = useAppDispatch();
  const theme = useAppSelector(
    (state) => state.settings.settings?.appearance.theme || "dark",
  );
  const nxmHandlerRegistered = useRef(false);
  const pendingDownloads = useRef<Set<string>>(new Set());

  // Collection installation state
  const [collectionModalOpen, setCollectionModalOpen] = useState(false);
  const [collectionInfo, setCollectionInfo] = useState<CollectionInfo | null>(
    null,
  );
  const [collectionProgress, setCollectionProgress] =
    useState<CollectionInstallProgress | null>(null);

  // FOMOD options modal state
  const [fomodModalOpen, setFomodModalOpen] = useState(false);
  const [fomodData, setFomodData] = useState<{
    modId: string;
    modName: string;
    fomodConfig: FomodConfig;
    gameId: string;
  } | null>(null);

  useEffect(() => {
    // Load settings on startup
    dispatch(loadSettings());
    // Detect games
    dispatch(detectGames());
    // Check auth status
    dispatch(checkAuth());
    // Load downloads
    dispatch(loadDownloads());

    // Prevent double registration in StrictMode
    if (nxmHandlerRegistered.current) {
      return;
    }
    nxmHandlerRegistered.current = true;

    // Set up download progress listeners with cleanup functions
    const unsubProgress = window.electron.downloads.onProgress((progress) => {
      dispatch(updateProgress(progress));
    });

    const unsubComplete = window.electron.downloads.onComplete((data) => {
      console.log("Download complete event:", data);
      dispatch(downloadComplete(data));
      dispatch(loadDownloads()); // Refresh the download list
      // Auto-install is handled by main process, we just wait for mod:installed event
    });

    // Listen for mod auto-installed event from main process
    const unsubModInstalled = window.electron.mods.onInstalled((data) => {
      console.log("Mod installed event:", data);
      dispatch(modInstalled({ mod: data.mod }));
      dispatch(
        addToast({
          type: "success",
          message: `Installed: ${data.mod.name}`,
          duration: 5000,
        }),
      );
    });

    const unsubError = window.electron.downloads.onError((data) => {
      dispatch(downloadError(data));
      dispatch(
        addToast({
          type: "error",
          message: `Download failed: ${data.error}`,
          duration: 8000,
        }),
      );
    });

    // Listen for mod install failures (download succeeded but extraction/installation failed)
    const unsubInstallFailed = window.electron.downloads.onInstallFailed(
      (data) => {
        console.error("Mod install failed:", data);
        dispatch(
          addToast({
            type: "error",
            message: `Failed to install ${data.modName}: Archive may be corrupted`,
            duration: 8000,
          }),
        );
      },
    );

    // Listen for FOMOD detection events
    const unsubFomodDetected = window.electron.mods.onFomodDetected((data) => {
      console.log("FOMOD detected:", data);
      setFomodData(data);
      setFomodModalOpen(true);
    });

    // Set up NXM protocol handler
    const unsubNxm = window.electron.nxm.onReceived(
      async (link, collectionInfo) => {
        console.log("NXM link received:", link, "collection:", collectionInfo);

        switch (link.type) {
          case "mod":
            await handleModDownload(link as NxmModLink, collectionInfo);
            break;

          case "collection":
            await handleCollectionDownload(link as NxmCollectionLink);
            break;

          case "oauth":
            dispatch(
              addToast({
                type: "info",
                message: "Processing OAuth callback...",
                duration: 3000,
              }),
            );
            // OAuth is handled by the main process
            dispatch(checkAuth());
            break;

          case "premium":
            dispatch(
              addToast({
                type: "info",
                message: "Premium membership detected",
                duration: 3000,
              }),
            );
            break;
        }
      },
    );

    async function handleModDownload(
      link: NxmModLink,
      collectionInfo?: { id: number; slug: string; name: string },
    ): Promise<void> {
      // Create a unique key for this download to prevent duplicates
      const downloadKey = `${link.gameId}-${link.modId}-${link.fileId}`;
      if (pendingDownloads.current.has(downloadKey)) {
        console.log(
          "Download already pending, skipping duplicate:",
          downloadKey,
        );
        return;
      }
      pendingDownloads.current.add(downloadKey);

      try {
        // Check if authenticated
        const authenticated = await window.electron.auth.isAuthenticated();
        if (!authenticated) {
          dispatch(
            addToast({
              type: "warning",
              message: "Please log in to Nexus Mods to download mods",
              duration: 5000,
            }),
          );
          return;
        }

        dispatch(
          addToast({
            type: "info",
            message: `Fetching mod info: ${link.gameId} (mod ${link.modId})`,
            duration: 3000,
          }),
        );

        // Get both mod info and file info from Nexus API for better metadata
        let modName = `Mod ${link.modId}`;
        let fileName = `mod_${link.modId}_${link.fileId}.zip`;
        let fileSize = 0;

        try {
          // Get mod info for the mod name
          const modInfo = await window.electron.nexus.getModInfo(
            link.gameId,
            link.modId,
          );

          console.log({ modInfo });
          if (modInfo && modInfo.name) {
            modName = modInfo.name;
          }
          console.log("Mod info:", modInfo);
        } catch (modErr) {
          console.warn("Failed to get mod info:", modErr);
        }

        try {
          // Get file info for file details
          const fileInfo = await window.electron.nexus.getFileInfo(
            link.gameId,
            link.modId,
            link.fileId,
          );
          console.log("File info:", fileInfo);
          if (fileInfo) {
            // Use file name if available, otherwise keep mod name
            if (fileInfo.name) {
              modName = fileInfo.name;
            }
            if (fileInfo.file_name) {
              fileName = fileInfo.file_name;
            }
            // Try size_in_bytes first, then size_kb * 1024, then size
            fileSize =
              fileInfo.size_in_bytes ||
              (fileInfo.size_kb ? fileInfo.size_kb * 1024 : 0) ||
              fileInfo.size ||
              0;
          }
        } catch (fileErr) {
          console.warn("Failed to get file info:", fileErr);
        }

        console.log("Starting download with:", { modName, fileName, fileSize });

        // Start download
        await window.electron.nexus.startNxmDownload({
          gameId: link.gameId,
          nexusModId: link.modId,
          nexusFileId: link.fileId,
          modName,
          fileName,
          fileSize,
          key: link.key,
          expires: link.expires,
          collectionId: collectionInfo?.id,
          collectionSlug: collectionInfo?.slug,
          collectionName: collectionInfo?.name,
        });

        dispatch(
          addToast({
            type: "success",
            message: `Download started: ${modName}`,
            duration: 5000,
          }),
        );
      } catch (error: any) {
        console.error("Failed to start download:", error);
        dispatch(
          addToast({
            type: "error",
            message: `Download failed: ${error.message || "Unknown error"}`,
            duration: 8000,
          }),
        );
      } finally {
        // Remove from pending after a delay to prevent rapid re-triggers
        setTimeout(() => {
          pendingDownloads.current.delete(downloadKey);
        }, 5000);
      }
    }

    async function handleCollectionDownload(
      link: NxmCollectionLink,
    ): Promise<void> {
      try {
        // Check if authenticated
        const authenticated = await window.electron.auth.isAuthenticated();
        if (!authenticated) {
          dispatch(
            addToast({
              type: "warning",
              message: "Please log in to Nexus Mods to install collections",
              duration: 5000,
            }),
          );
          return;
        }

        dispatch(
          addToast({
            type: "info",
            message: `Fetching collection info: ${link.collectionSlug}...`,
            duration: 3000,
          }),
        );

        // Get collection info
        const revisionNumber =
          link.revisionNumber === -1 ? undefined : link.revisionNumber;
        const info = await window.electron.collections.getInfo(
          link.collectionSlug,
          revisionNumber,
        );
        console.log("Collection info:", info);

        // Show the collection install modal
        setCollectionInfo(info);
        setCollectionModalOpen(true);
      } catch (error: any) {
        console.error("Failed to get collection info:", error);
        dispatch(
          addToast({
            type: "error",
            message: `Failed to get collection: ${error.message || "Unknown error"}`,
            duration: 8000,
          }),
        );
      }
    }

    // Cleanup function to remove all event listeners
    return () => {
      unsubProgress();
      unsubComplete();
      unsubModInstalled();
      unsubError();
      unsubInstallFailed();
      unsubFomodDetected();
      unsubNxm();
      nxmHandlerRegistered.current = false;
    };
  }, [dispatch]);

  // Apply theme
  useEffect(() => {
    const root = document.documentElement;

    if (theme === "system") {
      const prefersDark = window.matchMedia(
        "(prefers-color-scheme: dark)",
      ).matches;
      root.setAttribute("data-theme", prefersDark ? "dark" : "light");

      // Listen for system theme changes
      const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
      const handleChange = (e: MediaQueryListEvent): void => {
        root.setAttribute("data-theme", e.matches ? "dark" : "light");
      };
      mediaQuery.addEventListener("change", handleChange);
      return () => mediaQuery.removeEventListener("change", handleChange);
    } else {
      root.setAttribute("data-theme", theme);
    }
    return undefined;
  }, [theme]);

  // Handle collection installation
  const handleInstallCollection = async () => {
    if (!collectionInfo) return;

    setCollectionProgress({
      collectionId: collectionInfo.id,
      collectionName: collectionInfo.name,
      totalMods: collectionInfo.mods.length,
      completedMods: 0,
      currentMod: "",
      status: "fetching",
    });

    try {
      // Install each mod one by one
      for (let i = 0; i < collectionInfo.mods.length; i++) {
        const mod = collectionInfo.mods[i];

        setCollectionProgress((prev) =>
          prev
            ? {
                ...prev,
                currentMod: mod.modName,
                status: "downloading",
              }
            : null,
        );

        try {
          const result = await window.electron.collections.installMod(
            mod.gameId || collectionInfo.gameId,
            mod.modId,
            mod.fileId,
            mod.modName,
            mod.fileName,
            mod.fileSize,
            mod.downloadUri,
            {
              collectionId: collectionInfo.id,
              collectionSlug: collectionInfo.slug,
              collectionName: collectionInfo.name,
            },
          );

          // Check if mod was skipped (already installed)
          if (
            result &&
            typeof result === "object" &&
            "skipped" in result &&
            (result as any).skipped
          ) {
            console.log(`Skipped already installed mod: ${mod.modName}`);
            setCollectionProgress((prev) =>
              prev
                ? {
                    ...prev,
                    currentMod: `${mod.modName} (already installed)`,
                    completedMods: i + 1,
                  }
                : null,
            );
          } else {
            setCollectionProgress((prev) =>
              prev
                ? {
                    ...prev,
                    completedMods: i + 1,
                  }
                : null,
            );
          }
        } catch (modError: any) {
          console.error(`Failed to install mod ${mod.modName}:`, modError);
          // Continue with next mod even if this one fails
          dispatch(
            addToast({
              type: "warning",
              message: `Failed to download ${mod.modName}: ${modError.message}`,
              duration: 5000,
            }),
          );
        }
      }

      setCollectionProgress((prev) =>
        prev
          ? {
              ...prev,
              status: "completed",
            }
          : null,
      );

      dispatch(
        addToast({
          type: "success",
          message: `Collection "${collectionInfo.name}" mods added to download queue`,
          duration: 5000,
        }),
      );

      // Close modal after a delay
      setTimeout(() => {
        setCollectionModalOpen(false);
        setCollectionInfo(null);
        setCollectionProgress(null);
      }, 2000);
    } catch (error: any) {
      console.error("Collection installation failed:", error);
      setCollectionProgress((prev) =>
        prev
          ? {
              ...prev,
              status: "error",
              error: error.message,
            }
          : null,
      );

      dispatch(
        addToast({
          type: "error",
          message: `Collection installation failed: ${error.message}`,
          duration: 8000,
        }),
      );
    }
  };

  const handleCloseCollectionModal = () => {
    if (collectionProgress?.status === "downloading") {
      // Don't allow closing while downloading
      return;
    }
    setCollectionModalOpen(false);
    setCollectionInfo(null);
    setCollectionProgress(null);
  };

  // Handle FOMOD options apply
  const handleApplyFomod = async (modId: string, selectedChoices: string[]) => {
    try {
      const result = await window.electron.mods.applyFomodChoices(
        modId,
        selectedChoices,
      );
      if (result.success) {
        dispatch(
          addToast({
            type: "success",
            message: `FOMOD options applied successfully`,
            duration: 5000,
          }),
        );
        // Refresh mods list if we have the gameId
        if (fomodData?.gameId) {
          dispatch(loadModsForGame(fomodData.gameId));
        }
      } else {
        dispatch(
          addToast({
            type: "error",
            message: `Failed to apply FOMOD options: ${result.error}`,
            duration: 8000,
          }),
        );
      }
    } catch (error: any) {
      console.error("Failed to apply FOMOD options:", error);
      dispatch(
        addToast({
          type: "error",
          message: `Failed to apply FOMOD options: ${error.message || "Unknown error"}`,
          duration: 8000,
        }),
      );
    } finally {
      setFomodModalOpen(false);
      setFomodData(null);
    }
  };

  // Handle FOMOD options cancel
  const handleCancelFomod = () => {
    setFomodModalOpen(false);
    setFomodData(null);
    dispatch(
      addToast({
        type: "info",
        message:
          "FOMOD options not applied. You can configure them later from the mod menu.",
        duration: 5000,
      }),
    );
  };

  return (
    <>
      <Routes>
        <Route path="/" element={<MainLayout />}>
          <Route index element={<DashboardPage />} />
          <Route path="games" element={<GamesPage />} />
          <Route path="games/:gameId/mods" element={<ModsPage />} />
          <Route path="downloads" element={<DownloadsPage />} />
          <Route path="settings" element={<SettingsPage />} />
        </Route>
      </Routes>

      {collectionModalOpen && collectionInfo && (
        <CollectionInstallModal
          collection={collectionInfo}
          progress={collectionProgress}
          onInstall={handleInstallCollection}
          onClose={handleCloseCollectionModal}
        />
      )}

      {fomodModalOpen && fomodData && (
        <FomodOptionsModal
          modId={fomodData.modId}
          modName={fomodData.modName}
          fomodConfig={fomodData.fomodConfig}
          gameId={fomodData.gameId}
          onApply={handleApplyFomod}
          onCancel={handleCancelFomod}
        />
      )}
    </>
  );
}

export default App;
