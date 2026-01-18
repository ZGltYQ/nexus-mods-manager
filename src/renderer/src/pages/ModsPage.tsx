import { useEffect, useState, useMemo } from "react";
import { useParams } from "react-router-dom";
import { useAppSelector, useAppDispatch } from "../store/hooks";
import {
  loadModsForGame,
  toggleModEnabled,
  installFromFile,
  uninstallMod,
  deployMods,
  disableAllMods,
  enableAllMods,
  uninstallAllMods,
  removeFromCollection,
  checkAllModUpdates,
} from "../store/slices/modsSlice";
import { addToast } from "../store/slices/toastSlice";
import PluginsModal from "../components/PluginsModal";
import FomodOptionsModal from "../components/modals/FomodOptionsModal";
import type { FomodConfig } from "@shared/types";
import styles from "./ModsPage.module.css";

export default function ModsPage(): JSX.Element {
  const { gameId } = useParams<{ gameId: string }>();
  const dispatch = useAppDispatch();
  const { managed } = useAppSelector((state) => state.games);
  const { byGame, loading, deploying, modUpdates } = useAppSelector(
    (state) => state.mods,
  );

  const [searchQuery, setSearchQuery] = useState("");
  const [activeTab, setActiveTab] = useState<string>("all");
  const [checkingAllUpdates, setCheckingAllUpdates] = useState(false);
  const [showPluginsModal, setShowPluginsModal] = useState(false);

  // FOMOD modal state
  const [fomodModalOpen, setFomodModalOpen] = useState(false);
  const [fomodData, setFomodData] = useState<{
    modId: string;
    modName: string;
    fomodConfig: FomodConfig;
  } | null>(null);
  // Track which mods have FOMOD options
  const [modsWithFomod, setModsWithFomod] = useState<Set<string>>(new Set());

  // Animation build state
  const [animationEngines, setAnimationEngines] = useState<
    Array<{
      name: "pandora" | "nemesis";
      displayName: string;
      executablePath: string;
    }>
  >([]);
  const [buildingAnimations, setBuildingAnimations] = useState(false);
  const [animationBuildProgress, setAnimationBuildProgress] =
    useState<string>("");

  const game = managed.find((g) => g.id === gameId);
  const gameMods = gameId ? byGame[gameId] : null;
  const mods = gameMods?.installed || [];

  // Get unique collections from mods (a mod can belong to multiple collections)
  const collections = useMemo(() => {
    const collectionMap = new Map<
      string,
      { id: number; slug: string; name: string; count: number }
    >();
    for (const mod of mods) {
      // Use the collections array (supports multi-collection)
      const modCollections = mod.collections || [];
      for (const col of modCollections) {
        const existing = collectionMap.get(col.collectionSlug);
        if (existing) {
          existing.count++;
        } else {
          collectionMap.set(col.collectionSlug, {
            id: col.collectionId,
            slug: col.collectionSlug,
            name: col.collectionName || col.collectionSlug,
            count: 1,
          });
        }
      }
    }
    return Array.from(collectionMap.values());
  }, [mods]);

  // Check if a mod belongs to a collection
  const modBelongsToCollection = (
    mod: (typeof mods)[0],
    collectionSlug: string,
  ): boolean => {
    return (mod.collections || []).some(
      (c) => c.collectionSlug === collectionSlug,
    );
  };

  // Check if a mod has no collections (manual/uncategorized)
  const modIsUncategorized = (mod: (typeof mods)[0]): boolean => {
    return !mod.collections || mod.collections.length === 0;
  };

  // Filter mods based on search query
  const filteredMods = useMemo(() => {
    if (!searchQuery.trim()) return mods;
    const query = searchQuery.toLowerCase();
    return mods.filter(
      (mod) =>
        mod.name.toLowerCase().includes(query) ||
        mod.author?.toLowerCase().includes(query),
    );
  }, [mods, searchQuery]);

  // Filter mods by active tab
  const displayedMods = useMemo(() => {
    if (activeTab === "all") return filteredMods;
    if (activeTab === "uncategorized")
      return filteredMods.filter((m) => modIsUncategorized(m));
    return filteredMods.filter((m) => modBelongsToCollection(m, activeTab));
  }, [filteredMods, activeTab]);

  useEffect(() => {
    if (gameId && !gameMods) {
      dispatch(loadModsForGame(gameId));
    }
  }, [gameId, gameMods, dispatch]);

  // Clear search and reset tab when switching games
  useEffect(() => {
    setSearchQuery("");
    setActiveTab("all");
  }, [gameId]);

  // Check which mods have unapplied FOMOD options
  useEffect(() => {
    const checkFomodMods = async () => {
      const fomodSet = new Set<string>();
      for (const mod of mods) {
        try {
          // First try to get cached config, then scan if not found
          let config = await window.electron.mods.getFomodConfig(mod.id);
          if (!config || !config.hasFomod) {
            // Scan the mod to detect FOMOD structure (this also updates the database)
            config = await window.electron.mods.scanForFomod(mod.id);
          }
          // Only show button for mods with FOMOD that hasn't been applied yet
          if (config && config.hasFomod && !config.applied) {
            fomodSet.add(mod.id);
          }
        } catch {
          // Ignore errors for individual mods
        }
      }
      setModsWithFomod(fomodSet);
    };
    if (mods.length > 0) {
      checkFomodMods();
    }
  }, [mods]);

  // Detect animation engines for this game (Pandora/Nemesis)
  useEffect(() => {
    const detectEngines = async () => {
      if (!gameId) return;
      try {
        const engines = await window.electron.animations.detectEngines(gameId);
        setAnimationEngines(engines);
      } catch (error) {
        console.error("Failed to detect animation engines:", error);
      }
    };
    detectEngines();
  }, [gameId]);

  // Listen for animation build progress
  useEffect(() => {
    const unsubProgress = window.electron.animations.onProgress((progress) => {
      setAnimationBuildProgress(progress.message);
      if (progress.stage === "complete" || progress.stage === "error") {
        setBuildingAnimations(false);
      }
    });
    return () => unsubProgress();
  }, []);

  const handleToggleMod = (modId: string, enabled: boolean): void => {
    dispatch(toggleModEnabled({ modId, enabled }));
  };

  const handleAddMod = async (): Promise<void> => {
    if (gameId) {
      try {
        const result = await dispatch(installFromFile({ gameId })).unwrap();
        if (result) {
          dispatch(
            addToast({
              type: "success",
              message: `Installed ${result.mod.name}`,
            }),
          );
        }
      } catch (error) {
        dispatch(
          addToast({
            type: "error",
            message: `Failed to install mod: ${error}`,
          }),
        );
      }
    }
  };

  const handleDeleteMod = async (modId: string): Promise<void> => {
    if (gameId && confirm("Are you sure you want to uninstall this mod?")) {
      try {
        await dispatch(uninstallMod({ gameId, modId })).unwrap();
        dispatch(addToast({ type: "success", message: "Mod uninstalled" }));
      } catch (error) {
        dispatch(
          addToast({
            type: "error",
            message: `Failed to uninstall mod: ${error}`,
          }),
        );
      }
    }
  };

  const handleRemoveFromCollection = async (
    modId: string,
    collectionSlug: string,
    modName: string,
  ): Promise<void> => {
    if (gameId) {
      const collectionName =
        collections.find((c) => c.slug === collectionSlug)?.name ||
        collectionSlug;
      if (
        confirm(
          `Remove "${modName}" from "${collectionName}"?\n\nThe mod files will be kept but it will no longer appear in this collection.`,
        )
      ) {
        try {
          await dispatch(
            removeFromCollection({ gameId, modId, collectionSlug }),
          ).unwrap();
          dispatch(
            addToast({
              type: "success",
              message: `Removed from ${collectionName}`,
            }),
          );
        } catch (error) {
          dispatch(
            addToast({
              type: "error",
              message: `Failed to remove from collection: ${error}`,
            }),
          );
        }
      }
    }
  };

  const handleDeploy = async (): Promise<void> => {
    if (gameId) {
      try {
        const profileId = `${gameId}_default`;
        const result = await dispatch(
          deployMods({ gameId, profileId }),
        ).unwrap();
        dispatch(
          addToast({
            type: "success",
            message: `Deployment complete: ${result.result.deployedFiles} files deployed`,
          }),
        );
      } catch (error) {
        dispatch(
          addToast({ type: "error", message: `Deployment failed: ${error}` }),
        );
      }
    }
  };

  const handleDisableAll = async (): Promise<void> => {
    if (gameId && mods.length > 0) {
      try {
        const modIds = mods.map((m) => m.id);
        await dispatch(disableAllMods({ gameId, modIds })).unwrap();
        dispatch(addToast({ type: "success", message: "All mods disabled" }));
      } catch (error) {
        dispatch(
          addToast({
            type: "error",
            message: `Failed to disable mods: ${error}`,
          }),
        );
      }
    }
  };

  const handleEnableAll = async (): Promise<void> => {
    if (gameId && mods.length > 0) {
      try {
        const modIds = mods.map((m) => m.id);
        await dispatch(enableAllMods({ gameId, modIds })).unwrap();
        dispatch(addToast({ type: "success", message: "All mods enabled" }));
      } catch (error) {
        dispatch(
          addToast({
            type: "error",
            message: `Failed to enable mods: ${error}`,
          }),
        );
      }
    }
  };

  const handleUninstallAll = async (): Promise<void> => {
    if (
      gameId &&
      mods.length > 0 &&
      confirm(
        `Are you sure you want to uninstall all ${mods.length} mods? This cannot be undone.`,
      )
    ) {
      try {
        const modIds = mods.map((m) => m.id);
        await dispatch(uninstallAllMods({ gameId, modIds })).unwrap();
        dispatch(
          addToast({ type: "success", message: "All mods uninstalled" }),
        );
      } catch (error) {
        dispatch(
          addToast({
            type: "error",
            message: `Failed to uninstall mods: ${error}`,
          }),
        );
      }
    }
  };

  const handleCheckAllUpdates = async (): Promise<void> => {
    if (!gameId || !game?.nexusGameId) return;

    // Filter mods that have nexusModId (can be checked for updates)
    const modsWithNexusId = mods.filter((m) => m.nexusModId);
    if (modsWithNexusId.length === 0) {
      dispatch(
        addToast({ type: "info", message: "No mods from Nexus Mods to check" }),
      );
      return;
    }

    setCheckingAllUpdates(true);
    try {
      const result = await dispatch(
        checkAllModUpdates({
          gameId,
          nexusGameId: game.nexusGameId,
          mods: modsWithNexusId.map((m) => ({
            modId: m.id,
            nexusModId: m.nexusModId!,
            version: m.version,
          })),
        }),
      ).unwrap();

      const updatesFound = result.results.filter(
        (r) => r.updateInfo.hasUpdate,
      ).length;
      if (updatesFound > 0) {
        dispatch(
          addToast({
            type: "info",
            message: `${updatesFound} update${updatesFound > 1 ? "s" : ""} available`,
          }),
        );
      } else {
        dispatch(
          addToast({ type: "success", message: "All mods are up to date" }),
        );
      }
    } catch (error) {
      dispatch(
        addToast({
          type: "error",
          message: `Failed to check updates: ${error}`,
        }),
      );
    } finally {
      setCheckingAllUpdates(false);
    }
  };

  const handleUpdateMod = async (mod: (typeof mods)[0]): Promise<void> => {
    const updateInfo = modUpdates[mod.id];
    if (!updateInfo?.latestFile || !game?.nexusGameId) return;

    // Open Nexus Mods page for manual download (for now)
    // In future: implement direct download with NXM protocol
    const nexusUrl = `https://www.nexusmods.com/${game.nexusGameId}/mods/${mod.nexusModId}?tab=files`;
    await window.electron.app.openExternal(nexusUrl);
    dispatch(
      addToast({
        type: "info",
        message: "Opening Nexus Mods download page...",
      }),
    );
  };

  // Handle opening FOMOD configuration modal
  const handleConfigureFomod = async (mod: (typeof mods)[0]): Promise<void> => {
    try {
      const fomodConfig = await window.electron.mods.getFomodConfig(mod.id);
      if (fomodConfig && fomodConfig.hasFomod) {
        setFomodData({
          modId: mod.id,
          modName: mod.name,
          fomodConfig,
        });
        setFomodModalOpen(true);
      } else {
        dispatch(
          addToast({
            type: "info",
            message: "This mod does not have FOMOD options",
          }),
        );
      }
    } catch (error) {
      console.error("Failed to get FOMOD config:", error);
      dispatch(
        addToast({
          type: "error",
          message: `Failed to get FOMOD config: ${error}`,
        }),
      );
    }
  };

  // Handle FOMOD options apply
  const handleApplyFomod = async (
    modId: string,
    selectedChoices: string[],
  ): Promise<void> => {
    try {
      const result = await window.electron.mods.applyFomodChoices(
        modId,
        selectedChoices,
      );
      if (result.success) {
        dispatch(
          addToast({
            type: "success",
            message: "FOMOD options applied successfully",
            duration: 5000,
          }),
        );
        // Refresh mods list
        if (gameId) {
          dispatch(loadModsForGame(gameId));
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
  const handleCancelFomod = (): void => {
    setFomodModalOpen(false);
    setFomodData(null);
  };

  // Handle animation build (Pandora/Nemesis)
  const handleBuildAnimations = async (): Promise<void> => {
    if (!gameId || animationEngines.length === 0) return;

    setBuildingAnimations(true);
    setAnimationBuildProgress("Starting animation build...");

    try {
      // Prefer Pandora over Nemesis (better Wine/Proton support)
      const preferredEngine =
        animationEngines.find((e) => e.name === "pandora") ||
        animationEngines[0];
      const result = await window.electron.animations.buildAnimations(
        gameId,
        preferredEngine.name,
      );

      if (result.success) {
        dispatch(
          addToast({
            type: "success",
            message: result.message,
            duration: 5000,
          }),
        );
      } else {
        dispatch(
          addToast({
            type: "error",
            message: result.message,
            duration: 8000,
          }),
        );
      }
    } catch (error: unknown) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      dispatch(
        addToast({
          type: "error",
          message: `Animation build failed: ${errorMessage}`,
          duration: 8000,
        }),
      );
    } finally {
      setBuildingAnimations(false);
      setAnimationBuildProgress("");
    }
  };

  // Count available updates
  const availableUpdatesCount = useMemo(() => {
    return mods.filter((m) => modUpdates[m.id]?.hasUpdate).length;
  }, [mods, modUpdates]);

  if (!game) {
    return (
      <div className={styles.modsPage}>
        <div className={styles.emptyState}>
          <h2>Game Not Found</h2>
          <p>The selected game could not be found.</p>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.modsPage}>
      <div className={styles.stickyHeader}>
        <div className={styles.header}>
          <div>
            <h1 className={styles.title}>{game.name}</h1>
            <p className={styles.subtitle}>
              {mods.length} mods installed •{" "}
              {mods.filter((m) => m.enabled).length} enabled
            </p>
          </div>
          <div className={styles.actions}>
            <button
              className={styles.secondaryButton}
              onClick={handleAddMod}
              disabled={loading}
            >
              <svg
                viewBox="0 0 24 24"
                fill="currentColor"
                width="18"
                height="18"
              >
                <path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z" />
              </svg>
              {loading ? "Installing..." : "Add Mod"}
            </button>
            <button
              className={styles.secondaryButton}
              onClick={() => setShowPluginsModal(true)}
              title="Manage ESP/ESM/ESL plugins"
            >
              <svg
                viewBox="0 0 24 24"
                fill="currentColor"
                width="18"
                height="18"
              >
                <path d="M14 2H6c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6zm4 18H6V4h7v5h5v11z" />
              </svg>
              Plugins
            </button>
            <button
              className={`${styles.secondaryButton} ${availableUpdatesCount > 0 ? styles.updateAvailable : ""}`}
              onClick={handleCheckAllUpdates}
              disabled={checkingAllUpdates || mods.length === 0}
              title={
                availableUpdatesCount > 0
                  ? `${availableUpdatesCount} update(s) available`
                  : "Check for mod updates"
              }
            >
              {checkingAllUpdates ? (
                <>
                  <div className={styles.spinnerSmall}></div>
                  Checking...
                </>
              ) : (
                <>
                  <svg
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    width="18"
                    height="18"
                  >
                    <path d="M21 10.12h-6.78l2.74-2.82c-2.73-2.7-7.15-2.8-9.88-.1-2.73 2.71-2.73 7.08 0 9.79s7.15 2.71 9.88 0C18.32 15.65 19 14.08 19 12.1h2c0 1.98-.88 4.55-2.64 6.29-3.51 3.48-9.21 3.48-12.72 0-3.5-3.47-3.53-9.11-.02-12.58s9.14-3.47 12.65 0L21 3v7.12z" />
                  </svg>
                  {availableUpdatesCount > 0
                    ? `Updates (${availableUpdatesCount})`
                    : "Check Updates"}
                </>
              )}
            </button>
            <button
              className={styles.secondaryButton}
              onClick={handleEnableAll}
              disabled={
                loading || mods.length === 0 || mods.every((m) => m.enabled)
              }
              title="Enable all mods"
            >
              <svg
                viewBox="0 0 24 24"
                fill="currentColor"
                width="18"
                height="18"
              >
                <path d="M18 7l-1.41-1.41-6.34 6.34 1.41 1.41L18 7zm4.24-1.41L11.66 16.17 7.48 12l-1.41 1.41L11.66 19l12-12-1.42-1.41zM.41 13.41L6 19l1.41-1.41L1.83 12 .41 13.41z" />
              </svg>
              Enable All
            </button>
            <button
              className={styles.secondaryButton}
              onClick={handleDisableAll}
              disabled={
                loading || mods.length === 0 || mods.every((m) => !m.enabled)
              }
              title="Disable all mods"
            >
              <svg
                viewBox="0 0 24 24"
                fill="currentColor"
                width="18"
                height="18"
              >
                <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
              </svg>
              Disable All
            </button>
            <button
              className={styles.dangerButton}
              onClick={handleUninstallAll}
              disabled={loading || mods.length === 0}
              title="Uninstall all mods"
            >
              <svg
                viewBox="0 0 24 24"
                fill="currentColor"
                width="18"
                height="18"
              >
                <path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" />
              </svg>
              Uninstall All
            </button>
            {animationEngines.length > 0 && (
              <button
                className={styles.secondaryButton}
                onClick={handleBuildAnimations}
                disabled={buildingAnimations}
                title={`Build animations with ${animationEngines[0]?.displayName || "Pandora/Nemesis"}`}
              >
                {buildingAnimations ? (
                  <>
                    <div className={styles.spinnerSmall}></div>
                    {animationBuildProgress || "Building..."}
                  </>
                ) : (
                  <>
                    <svg
                      viewBox="0 0 24 24"
                      fill="currentColor"
                      width="18"
                      height="18"
                    >
                      <path d="M15 6H3v2h12V6zm0 4H3v2h12v-2zM3 16h8v-2H3v2zM17 6v8.18c-.31-.11-.65-.18-1-.18-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3V8h3V6h-5z" />
                    </svg>
                    Build Animations
                  </>
                )}
              </button>
            )}
            <button
              className={styles.deployButton}
              onClick={handleDeploy}
              disabled={deploying || mods.length === 0}
            >
              {deploying ? (
                <>
                  <div className={styles.spinner}></div>
                  Deploying...
                </>
              ) : (
                <>
                  <svg
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    width="18"
                    height="18"
                  >
                    <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z" />
                  </svg>
                  Deploy
                </>
              )}
            </button>
          </div>
        </div>

        {mods.length > 0 && (
          <div className={styles.searchBar}>
            <svg viewBox="0 0 24 24" fill="currentColor" width="18" height="18">
              <path d="M15.5 14h-.79l-.28-.27C15.41 12.59 16 11.11 16 9.5 16 5.91 13.09 3 9.5 3S3 5.91 3 9.5 5.91 16 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z" />
            </svg>
            <input
              type="text"
              placeholder="Search mods by name or author..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className={styles.searchInput}
            />
            {searchQuery && (
              <button
                className={styles.clearSearch}
                onClick={() => setSearchQuery("")}
                title="Clear search"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  width="18"
                  height="18"
                >
                  <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
                </svg>
              </button>
            )}
            {searchQuery && (
              <span className={styles.searchResults}>
                {filteredMods.length} of {mods.length} mods
              </span>
            )}
          </div>
        )}

        {mods.length > 0 &&
          (collections.length > 0 ||
            mods.some((m) => modIsUncategorized(m))) && (
            <div className={styles.tabsContainer}>
              <button
                className={`${styles.tab} ${activeTab === "all" ? styles.activeTab : ""}`}
                onClick={() => setActiveTab("all")}
              >
                All Mods ({mods.length})
              </button>
              {collections.map((col) => (
                <button
                  key={col.slug}
                  className={`${styles.tab} ${activeTab === col.slug ? styles.activeTab : ""}`}
                  onClick={() => setActiveTab(col.slug)}
                >
                  {col.name} ({col.count})
                </button>
              ))}
              {mods.some((m) => modIsUncategorized(m)) && (
                <button
                  className={`${styles.tab} ${activeTab === "uncategorized" ? styles.activeTab : ""}`}
                  onClick={() => setActiveTab("uncategorized")}
                >
                  Manual ({mods.filter((m) => modIsUncategorized(m)).length})
                </button>
              )}
            </div>
          )}
      </div>

      <div className={styles.scrollableContent}>
        {loading ? (
          <div className={styles.loadingState}>
            <div className={styles.spinner}></div>
            <span>Loading mods...</span>
          </div>
        ) : mods.length === 0 ? (
          <div className={styles.emptyState}>
            <svg viewBox="0 0 24 24" fill="currentColor" width="64" height="64">
              <path d="M20 6h-8l-2-2H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm0 12H4V8h16v10z" />
            </svg>
            <h2>No Mods Installed</h2>
            <p>
              Download mods from Nexus Mods or add them manually to get started.
            </p>
            <button
              className={styles.primaryButton}
              onClick={handleAddMod}
              disabled={loading}
            >
              <svg
                viewBox="0 0 24 24"
                fill="currentColor"
                width="18"
                height="18"
              >
                <path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z" />
              </svg>
              {loading ? "Installing..." : "Add Your First Mod"}
            </button>
          </div>
        ) : displayedMods.length === 0 && searchQuery ? (
          <div className={styles.emptyState}>
            <svg viewBox="0 0 24 24" fill="currentColor" width="64" height="64">
              <path d="M15.5 14h-.79l-.28-.27C15.41 12.59 16 11.11 16 9.5 16 5.91 13.09 3 9.5 3S3 5.91 3 9.5 5.91 16 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z" />
            </svg>
            <h2>No Mods Found</h2>
            <p>No mods match your search "{searchQuery}"</p>
            <button
              className={styles.secondaryButton}
              onClick={() => setSearchQuery("")}
            >
              Clear Search
            </button>
          </div>
        ) : displayedMods.length === 0 ? (
          <div className={styles.emptyState}>
            <svg viewBox="0 0 24 24" fill="currentColor" width="64" height="64">
              <path d="M20 6h-8l-2-2H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm0 12H4V8h16v10z" />
            </svg>
            <h2>No Mods in This Category</h2>
            <p>There are no mods in this collection tab.</p>
          </div>
        ) : (
          <div className={styles.modsList}>
            {displayedMods.map((mod) => (
              <div
                key={mod.id}
                className={`${styles.modCard} ${!mod.enabled ? styles.disabled : ""}`}
              >
                <label className={styles.modCheckbox}>
                  <input
                    type="checkbox"
                    checked={mod.enabled}
                    onChange={(e) => handleToggleMod(mod.id, e.target.checked)}
                  />
                  <span className={styles.checkmark}></span>
                </label>
                <div className={styles.modInfo}>
                  <h3 className={styles.modName}>
                    {mod.name}
                    {modUpdates[mod.id]?.hasUpdate && (
                      <span
                        className={styles.updateBadge}
                        title={`Update available: v${modUpdates[mod.id].latestVersion}`}
                      >
                        UPDATE
                      </span>
                    )}
                  </h3>
                  <div className={styles.modMeta}>
                    <span>v{mod.version}</span>
                    {modUpdates[mod.id]?.hasUpdate && (
                      <>
                        <span className={styles.updateArrow}>→</span>
                        <span className={styles.newVersion}>
                          v{modUpdates[mod.id].latestVersion}
                        </span>
                      </>
                    )}
                    <span>•</span>
                    <span>{mod.author}</span>
                    <span>•</span>
                    <span>{mod.files.length} files</span>
                  </div>
                </div>
                <div className={styles.modActions}>
                  {/* Update button - shows when update is available */}
                  {modUpdates[mod.id]?.hasUpdate && (
                    <button
                      className={styles.updateButton}
                      title={`Update to v${modUpdates[mod.id].latestVersion}`}
                      onClick={() => handleUpdateMod(mod)}
                    >
                      <svg
                        viewBox="0 0 24 24"
                        fill="currentColor"
                        width="18"
                        height="18"
                      >
                        <path d="M21 10.12h-6.78l2.74-2.82c-2.73-2.7-7.15-2.8-9.88-.1-2.73 2.71-2.73 7.08 0 9.79s7.15 2.71 9.88 0C18.32 15.65 19 14.08 19 12.1h2c0 1.98-.88 4.55-2.64 6.29-3.51 3.48-9.21 3.48-12.72 0-3.5-3.47-3.53-9.11-.02-12.58s9.14-3.47 12.65 0L21 3v7.12z" />
                      </svg>
                      Update
                    </button>
                  )}
                  <button
                    className={styles.iconButton}
                    title="View on Nexus Mods"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      fill="currentColor"
                      width="18"
                      height="18"
                    >
                      <path d="M19 19H5V5h7V3H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2v-7h-2v7zM14 3v2h3.59l-9.83 9.83 1.41 1.41L19 6.41V10h2V3h-7z" />
                    </svg>
                  </button>
                  {/* FOMOD configuration button - only show for mods with unapplied FOMOD options */}
                  {modsWithFomod.has(mod.id) && (
                    <button
                      className={styles.iconButton}
                      title="Configure FOMOD Options (requires configuration)"
                      onClick={() => handleConfigureFomod(mod)}
                    >
                      <svg
                        viewBox="0 0 24 24"
                        fill="currentColor"
                        width="18"
                        height="18"
                      >
                        <path d="M19.14,12.94c0.04-0.3,0.06-0.61,0.06-0.94c0-0.32-0.02-0.64-0.07-0.94l2.03-1.58c0.18-0.14,0.23-0.41,0.12-0.61 l-1.92-3.32c-0.12-0.22-0.37-0.29-0.59-0.22l-2.39,0.96c-0.5-0.38-1.03-0.7-1.62-0.94L14.4,2.81c-0.04-0.24-0.24-0.41-0.48-0.41 h-3.84c-0.24,0-0.43,0.17-0.47,0.41L9.25,5.35C8.66,5.59,8.12,5.92,7.63,6.29L5.24,5.33c-0.22-0.08-0.47,0-0.59,0.22L2.74,8.87 C2.62,9.08,2.66,9.34,2.86,9.48l2.03,1.58C4.84,11.36,4.8,11.69,4.8,12s0.02,0.64,0.07,0.94l-2.03,1.58 c-0.18,0.14-0.23,0.41-0.12,0.61l1.92,3.32c0.12,0.22,0.37,0.29,0.59,0.22l2.39-0.96c0.5,0.38,1.03,0.7,1.62,0.94l0.36,2.54 c0.05,0.24,0.24,0.41,0.48,0.41h3.84c0.24,0,0.44-0.17,0.47-0.41l0.36-2.54c0.59-0.24,1.13-0.56,1.62-0.94l2.39,0.96 c0.22,0.08,0.47,0,0.59-0.22l1.92-3.32c0.12-0.22,0.07-0.47-0.12-0.61L19.14,12.94z M12,15.6c-1.98,0-3.6-1.62-3.6-3.6 s1.62-3.6,3.6-3.6s3.6,1.62,3.6,3.6S13.98,15.6,12,15.6z" />
                      </svg>
                    </button>
                  )}
                  {/* Show "Remove from Collection" when viewing a specific collection tab */}
                  {activeTab !== "all" && activeTab !== "uncategorized" && (
                    <button
                      className={styles.iconButton}
                      title="Remove from Collection"
                      onClick={() =>
                        handleRemoveFromCollection(mod.id, activeTab, mod.name)
                      }
                    >
                      <svg
                        viewBox="0 0 24 24"
                        fill="currentColor"
                        width="18"
                        height="18"
                      >
                        <path d="M19 13H5v-2h14v2z" />
                      </svg>
                    </button>
                  )}
                  <button
                    className={styles.iconButton}
                    title="Uninstall Mod"
                    onClick={() => handleDeleteMod(mod.id)}
                  >
                    <svg
                      viewBox="0 0 24 24"
                      fill="currentColor"
                      width="18"
                      height="18"
                    >
                      <path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" />
                    </svg>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Plugins Modal */}
      {showPluginsModal && gameId && game && (
        <PluginsModal
          gameId={gameId}
          gameName={game.name}
          onClose={() => setShowPluginsModal(false)}
        />
      )}

      {/* FOMOD Options Modal */}
      {fomodModalOpen && fomodData && gameId && (
        <FomodOptionsModal
          modId={fomodData.modId}
          modName={fomodData.modName}
          fomodConfig={fomodData.fomodConfig}
          gameId={gameId}
          onApply={handleApplyFomod}
          onCancel={handleCancelFomod}
        />
      )}
    </div>
  );
}
