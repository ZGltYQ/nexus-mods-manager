import { useState, useEffect } from 'react';
import type { CollectionInfo, CollectionInstallProgress } from '@shared/types';
import styles from './CollectionInstallModal.module.css';

interface CollectionInstallModalProps {
  collection: CollectionInfo;
  progress: CollectionInstallProgress | null;
  onInstall: () => void;
  onClose: () => void;
}

interface AutomationProgress {
  current: number;
  total: number;
  modName: string;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

interface FailedMod {
  modName: string;
  error: string;
}

export default function CollectionInstallModal({
  collection,
  progress,
  onInstall,
  onClose,
}: CollectionInstallModalProps): JSX.Element {
  const [isPremium, setIsPremium] = useState<boolean | null>(null);
  const [automationRunning, setAutomationRunning] = useState(false);
  const [automationProgress, setAutomationProgress] = useState<AutomationProgress | null>(null);
  const [automationError, setAutomationError] = useState<string | null>(null);
  const [automationComplete, setAutomationComplete] = useState(false);
  const [failedMods, setFailedMods] = useState<FailedMod[]>([]);
  const [installedCount, setInstalledCount] = useState(0);
  const [skippedCount, setSkippedCount] = useState(0);
  const [showFailedList, setShowFailedList] = useState(false);

  const isInstalling = progress?.status === 'downloading' || progress?.status === 'fetching';
  const isCompleted = progress?.status === 'completed';
  const isError = progress?.status === 'error';

  // Check premium status on mount
  useEffect(() => {
    window.electron.collections.checkPremium().then(setIsPremium);

    // Set up automation event listeners
    const unsubProgress = window.electron.collections.onAutomationProgress((data) => {
      setAutomationProgress(data);
      // Track skipped mods (indicated by "(already installed)" in mod name)
      if (data.modName.includes('(already installed)')) {
        setSkippedCount(prev => prev + 1);
      }
    });

    const unsubComplete = window.electron.collections.onAutomationComplete(() => {
      setAutomationRunning(false);
      setAutomationComplete(true);
    });

    const unsubError = window.electron.collections.onAutomationError((data) => {
      setAutomationRunning(false);
      setAutomationError(data.error);
    });

    // Track install successes and failures
    const unsubInstallFailed = window.electron.downloads.onInstallFailed((data) => {
      setFailedMods(prev => [...prev, { modName: data.modName, error: data.error }]);
    });

    const unsubInstalled = window.electron.mods.onInstalled(() => {
      setInstalledCount(prev => prev + 1);
    });

    return () => {
      unsubProgress();
      unsubComplete();
      unsubError();
      unsubInstallFailed();
      unsubInstalled();
    };
  }, []);

  const handleStartAutomation = async () => {
    setAutomationRunning(true);
    setAutomationError(null);
    setAutomationComplete(false);
    setAutomationProgress(null);
    setFailedMods([]);
    setInstalledCount(0);
    setSkippedCount(0);
    setShowFailedList(false);

    await window.electron.collections.startAutomation(collection.gameId, collection.slug);
  };

  const handleStopAutomation = async () => {
    await window.electron.collections.stopAutomation();
  };

  const canClose = !isInstalling && !automationRunning;

  return (
    <div className={styles.overlay} onClick={canClose ? onClose : undefined}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        <div className={styles.header}>
          <h2 className={styles.title}>Install Collection</h2>
          {canClose && (
            <button className={styles.closeButton} onClick={onClose}>
              <svg viewBox="0 0 24 24" fill="currentColor" width="20" height="20">
                <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
              </svg>
            </button>
          )}
        </div>

        <div className={styles.content}>
          {/* Collection Info */}
          <div className={styles.collectionHeader}>
            {collection.imageUrl && (
              <img
                src={collection.imageUrl}
                alt={collection.name}
                className={styles.collectionImage}
              />
            )}
            <div className={styles.collectionInfo}>
              <h3 className={styles.collectionName}>{collection.name}</h3>
              <p className={styles.collectionAuthor}>by {collection.author}</p>
              <p className={styles.collectionMeta}>
                <span>{collection.totalMods} mods</span>
                <span className={styles.separator}>•</span>
                <span>{formatBytes(collection.totalSize)}</span>
                <span className={styles.separator}>•</span>
                <span>Revision {collection.revisionNumber}</span>
              </p>
            </div>
          </div>

          {collection.summary && (
            <p className={styles.collectionSummary}>{collection.summary}</p>
          )}

          {/* Premium Status */}
          {isPremium === false && !progress && !automationRunning && !automationComplete && (
            <div className={styles.premiumNote}>
              <svg viewBox="0 0 24 24" fill="currentColor" width="20" height="20">
                <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z" />
              </svg>
              <div>
                <strong>Free User</strong>
                <p>You're not a premium member. Use browser automation to download mods automatically.</p>
              </div>
            </div>
          )}

          {/* Mod List (only show when not in progress) */}
          {!progress && !automationRunning && !automationComplete && (
            <div className={styles.modList}>
              <h4 className={styles.modListTitle}>Mods in this collection ({collection.mods.length})</h4>
              <div className={styles.modListScroll}>
                {collection.mods.map((mod, index) => (
                  <div key={`${mod.modId}-${mod.fileId}`} className={styles.modItem}>
                    <span className={styles.modIndex}>{index + 1}</span>
                    <div className={styles.modInfo}>
                      <span className={styles.modName}>{mod.modName}</span>
                      <span className={styles.modMeta}>
                        {mod.version && <span className={styles.modVersion}>v{mod.version}</span>}
                        {mod.author && <span className={styles.modAuthor}>by {mod.author}</span>}
                        <span className={styles.modSize}>{formatBytes(mod.fileSize)}</span>
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Automation Progress */}
          {automationRunning && automationProgress && (
            <div className={styles.progressSection}>
              <div className={styles.progressHeader}>
                <span className={styles.progressStatus}>
                  Downloading: {automationProgress.modName}
                </span>
                <span className={styles.progressCount}>
                  {automationProgress.current} / {automationProgress.total}
                </span>
              </div>
              <div className={styles.progressBar}>
                <div
                  className={styles.progressFill}
                  style={{ width: `${(automationProgress.current / automationProgress.total) * 100}%` }}
                />
              </div>
              <p className={styles.progressNote}>
                A browser window is open. It will automatically click download buttons for each mod.
              </p>
            </div>
          )}

          {/* Automation Complete */}
          {automationComplete && (
            <div className={styles.successSection}>
              <svg viewBox="0 0 24 24" fill="currentColor" width="48" height="48">
                <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z" />
              </svg>
              <h3>Collection Download Complete</h3>
              <div className={styles.summary}>
                {installedCount > 0 && (
                  <p className={styles.successCount}>
                    <svg viewBox="0 0 24 24" fill="currentColor" width="16" height="16">
                      <path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z" />
                    </svg>
                    {installedCount} mods installed successfully
                  </p>
                )}
                {skippedCount > 0 && (
                  <p className={styles.skippedCount}>
                    <svg viewBox="0 0 24 24" fill="currentColor" width="16" height="16">
                      <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z" />
                    </svg>
                    {skippedCount} mods already installed (skipped)
                  </p>
                )}
                {failedMods.length > 0 && (
                  <div className={styles.failedSection}>
                    <button
                      className={styles.failedToggle}
                      onClick={() => setShowFailedList(!showFailedList)}
                    >
                      <svg viewBox="0 0 24 24" fill="currentColor" width="16" height="16">
                        <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
                      </svg>
                      {failedMods.length} mods failed to install
                      <svg
                        viewBox="0 0 24 24"
                        fill="currentColor"
                        width="16"
                        height="16"
                        className={`${styles.chevron} ${showFailedList ? styles.chevronUp : ''}`}
                      >
                        <path d="M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6 1.41-1.41z" />
                      </svg>
                    </button>
                    {showFailedList && (
                      <div className={styles.failedList}>
                        {failedMods.map((mod, i) => (
                          <div key={i} className={styles.failedMod}>
                            <span className={styles.failedModName}>{mod.modName}</span>
                            <span className={styles.failedModError}>{mod.error}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {installedCount === 0 && skippedCount === 0 && failedMods.length === 0 && (
                  <p>The browser has clicked all download buttons. Check the Downloads page for progress.</p>
                )}
              </div>
            </div>
          )}

          {/* Automation Error */}
          {automationError && (
            <div className={styles.errorSection}>
              <svg viewBox="0 0 24 24" fill="currentColor" width="24" height="24">
                <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z" />
              </svg>
              <span>{automationError}</span>
            </div>
          )}

          {/* Premium Progress (original) */}
          {progress && (
            <div className={styles.progressSection}>
              <div className={styles.progressHeader}>
                <span className={styles.progressStatus}>
                  {progress.status === 'fetching' && 'Preparing...'}
                  {progress.status === 'downloading' && `Downloading: ${progress.currentMod}`}
                  {progress.status === 'completed' && 'Installation Complete!'}
                  {progress.status === 'error' && `Error: ${progress.error}`}
                </span>
                <span className={styles.progressCount}>
                  {progress.completedMods} / {progress.totalMods}
                </span>
              </div>
              <div className={styles.progressBar}>
                <div
                  className={`${styles.progressFill} ${isCompleted ? styles.progressComplete : ''} ${isError ? styles.progressError : ''}`}
                  style={{ width: `${(progress.completedMods / progress.totalMods) * 100}%` }}
                />
              </div>
            </div>
          )}

          {/* Info note */}
          {!progress && !automationRunning && !automationComplete && (
            <div className={styles.note}>
              <svg viewBox="0 0 24 24" fill="currentColor" width="16" height="16">
                <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z" />
              </svg>
              <span>
                {isPremium
                  ? 'As a premium member, mods will be downloaded automatically via API.'
                  : 'Browser automation will open Chrome and click "Download with Manager" for each mod automatically.'}
              </span>
            </div>
          )}
        </div>

        <div className={styles.footer}>
          {!progress && !automationRunning && !automationComplete && (
            <>
              <button className={styles.cancelButton} onClick={onClose}>
                Cancel
              </button>
              {isPremium ? (
                <button className={styles.installButton} onClick={onInstall}>
                  <svg viewBox="0 0 24 24" fill="currentColor" width="18" height="18">
                    <path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z" />
                  </svg>
                  Install {collection.totalMods} Mods
                </button>
              ) : (
                <button className={styles.installButton} onClick={handleStartAutomation}>
                  <svg viewBox="0 0 24 24" fill="currentColor" width="18" height="18">
                    <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z" />
                  </svg>
                  Start Automated Download
                </button>
              )}
            </>
          )}

          {automationRunning && (
            <button className={styles.cancelButton} onClick={handleStopAutomation}>
              Stop Automation
            </button>
          )}

          {isInstalling && (
            <p className={styles.installingNote}>Please wait while mods are being queued for download...</p>
          )}

          {(isCompleted || automationComplete) && (
            <button className={styles.installButton} onClick={onClose}>
              Done
            </button>
          )}

          {(isError || automationError) && !automationRunning && (
            <>
              <button className={styles.cancelButton} onClick={onClose}>
                Close
              </button>
              {isPremium ? (
                <button className={styles.installButton} onClick={onInstall}>
                  Retry
                </button>
              ) : (
                <button className={styles.installButton} onClick={handleStartAutomation}>
                  Retry Automation
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
