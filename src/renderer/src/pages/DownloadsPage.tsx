import { useEffect } from 'react';
import { useAppSelector, useAppDispatch } from '../store/hooks';
import { loadDownloads, pauseDownload, resumeDownload, cancelDownload, pauseAllDownloads, clearCompletedDownloads } from '../store/slices/downloadsSlice';
import styles from './DownloadsPage.module.css';

export default function DownloadsPage(): JSX.Element {
  const dispatch = useAppDispatch();
  const { queue, active, history, loading } = useAppSelector((state) => state.downloads);

  useEffect(() => {
    dispatch(loadDownloads());
  }, [dispatch]);

  const formatBytes = (bytes: number | undefined | null): string => {
    if (bytes === undefined || bytes === null || isNaN(bytes) || bytes <= 0) return 'Unknown size';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  const formatSpeed = (bytesPerSecond: number): string => {
    return formatBytes(bytesPerSecond) + '/s';
  };

  const formatEta = (seconds: number): string => {
    if (seconds < 60) return `${Math.round(seconds)}s`;
    if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
    return `${Math.round(seconds / 3600)}h`;
  };

  return (
    <div className={styles.downloadsPage}>
      <div className={styles.header}>
        <h1 className={styles.title}>Downloads</h1>
        <div className={styles.actions}>
          <button
            className={styles.secondaryButton}
            onClick={() => dispatch(pauseAllDownloads())}
            disabled={queue.filter(d => d.status === 'downloading').length === 0}
          >
            Pause All
          </button>
          <button
            className={styles.secondaryButton}
            onClick={() => dispatch(clearCompletedDownloads())}
            disabled={history.length === 0}
          >
            Clear Completed
          </button>
        </div>
      </div>

      {loading ? (
        <div className={styles.loadingState}>
          <div className={styles.spinner}></div>
          <span>Loading downloads...</span>
        </div>
      ) : (
        <>
          {queue.length > 0 && (
            <section className={styles.section}>
              <h2 className={styles.sectionTitle}>Active Downloads ({queue.length})</h2>
              <div className={styles.downloadList}>
                {queue.map((download) => {
                  const progress = active[download.id];
                  const percentage = progress
                    ? Math.round((progress.bytesDownloaded / progress.totalBytes) * 100)
                    : 0;

                  return (
                    <div key={download.id} className={styles.downloadCard}>
                      <div className={styles.downloadInfo}>
                        <h3 className={styles.downloadName}>{download.modName}</h3>
                        <p className={styles.downloadFile}>{download.fileName}</p>
                        <div className={styles.downloadMeta}>
                          <span className={styles.status}>{download.status}</span>
                          {progress && (
                            <>
                              <span>•</span>
                              <span>{formatBytes(progress.bytesDownloaded)} / {formatBytes(progress.totalBytes)}</span>
                              <span>•</span>
                              <span>{formatSpeed(progress.speed)}</span>
                              <span>•</span>
                              <span>ETA: {formatEta(progress.eta)}</span>
                            </>
                          )}
                        </div>
                      </div>
                      <div className={styles.downloadProgress}>
                        <div className={styles.progressBar}>
                          <div
                            className={styles.progressFill}
                            style={{ width: `${percentage}%` }}
                          ></div>
                        </div>
                        <span className={styles.progressText}>{percentage}%</span>
                      </div>
                      <div className={styles.downloadActions}>
                        {download.status === 'downloading' ? (
                          <button
                            className={styles.iconButton}
                            onClick={() => dispatch(pauseDownload(download.id))}
                            title="Pause"
                          >
                            <svg viewBox="0 0 24 24" fill="currentColor" width="18" height="18">
                              <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" />
                            </svg>
                          </button>
                        ) : download.status === 'paused' ? (
                          <button
                            className={styles.iconButton}
                            onClick={() => dispatch(resumeDownload(download.id))}
                            title="Resume"
                          >
                            <svg viewBox="0 0 24 24" fill="currentColor" width="18" height="18">
                              <path d="M8 5v14l11-7z" />
                            </svg>
                          </button>
                        ) : null}
                        <button
                          className={styles.iconButton}
                          onClick={() => dispatch(cancelDownload(download.id))}
                          title="Cancel"
                        >
                          <svg viewBox="0 0 24 24" fill="currentColor" width="18" height="18">
                            <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
                          </svg>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {history.length > 0 && (
            <section className={styles.section}>
              <h2 className={styles.sectionTitle}>Completed</h2>
              <div className={styles.downloadList}>
                {history.slice(0, 10).map((download) => (
                  <div key={download.id} className={styles.downloadCard}>
                    <div className={styles.downloadInfo}>
                      <h3 className={styles.downloadName}>{download.modName || 'Unknown Mod'}</h3>
                      <p className={styles.downloadFile}>{download.fileName || 'Unknown file'}</p>
                      <div className={styles.downloadMeta}>
                        <span className={styles.statusComplete}>Auto-installed</span>
                        <span>•</span>
                        <span>{formatBytes(download.fileSize)}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {queue.length === 0 && history.length === 0 && (
            <div className={styles.emptyState}>
              <svg viewBox="0 0 24 24" fill="currentColor" width="64" height="64">
                <path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z" />
              </svg>
              <h2>No Downloads</h2>
              <p>
                Click "Download with manager" on Nexus Mods to start downloading mods.
              </p>
            </div>
          )}
        </>
      )}
    </div>
  );
}
