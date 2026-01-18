import { useState, useMemo, useEffect } from 'react';
import { useAppDispatch, useAppSelector } from '../store/hooks';
import {
  loadPluginsForGame,
  scanAndSyncPlugins,
  togglePluginEnabled,
  enableAllPlugins,
  disableAllPlugins,
  syncPluginsToFile,
} from '../store/slices/pluginsSlice';
import { addToast } from '../store/slices/toastSlice';
import styles from './PluginsModal.module.css';

interface PluginsModalProps {
  gameId: string;
  gameName: string;
  onClose: () => void;
}

export default function PluginsModal({ gameId, gameName, onClose }: PluginsModalProps): JSX.Element {
  const dispatch = useAppDispatch();
  const { byGame, loading, syncing } = useAppSelector((state) => state.plugins);
  const plugins = byGame[gameId] || [];
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState<'all' | 'enabled' | 'disabled' | 'esm' | 'esp' | 'esl'>('all');
  const [hasChanges, setHasChanges] = useState(false);

  // Load plugins when modal opens
  useEffect(() => {
    dispatch(loadPluginsForGame(gameId));
  }, [dispatch, gameId]);

  // Filter plugins
  const filteredPlugins = useMemo(() => {
    let result = plugins;

    // Filter by type
    if (filterType === 'enabled') {
      result = result.filter(p => p.enabled);
    } else if (filterType === 'disabled') {
      result = result.filter(p => !p.enabled);
    } else if (filterType === 'esm') {
      result = result.filter(p => p.extension === '.esm');
    } else if (filterType === 'esp') {
      result = result.filter(p => p.extension === '.esp');
    } else if (filterType === 'esl') {
      result = result.filter(p => p.extension === '.esl');
    }

    // Filter by search
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      result = result.filter(p =>
        p.filename.toLowerCase().includes(query) ||
        p.modName?.toLowerCase().includes(query)
      );
    }

    return result;
  }, [plugins, filterType, searchQuery]);

  // Count stats
  const stats = useMemo(() => {
    const total = plugins.length;
    const enabled = plugins.filter(p => p.enabled).length;
    const esm = plugins.filter(p => p.extension === '.esm').length;
    const esp = plugins.filter(p => p.extension === '.esp').length;
    const esl = plugins.filter(p => p.extension === '.esl').length;
    return { total, enabled, disabled: total - enabled, esm, esp, esl };
  }, [plugins]);

  const handleScanPlugins = async (): Promise<void> => {
    try {
      const result = await dispatch(scanAndSyncPlugins(gameId)).unwrap();
      dispatch(addToast({
        type: 'success',
        message: `Scan complete: ${result.added} added, ${result.removed} removed`
      }));
    } catch (error) {
      dispatch(addToast({ type: 'error', message: `Failed to scan plugins: ${error}` }));
    }
  };

  const handleTogglePlugin = async (filename: string, enabled: boolean): Promise<void> => {
    await dispatch(togglePluginEnabled({ gameId, filename, enabled }));
    setHasChanges(true);
  };

  const handleEnableAll = async (): Promise<void> => {
    const filenames = filteredPlugins.filter(p => !p.enabled).map(p => p.filename);
    if (filenames.length > 0) {
      await dispatch(enableAllPlugins({ gameId, filenames }));
      setHasChanges(true);
      dispatch(addToast({ type: 'success', message: `Enabled ${filenames.length} plugins` }));
    }
  };

  const handleDisableAll = async (): Promise<void> => {
    const filenames = filteredPlugins.filter(p => p.enabled).map(p => p.filename);
    if (filenames.length > 0) {
      await dispatch(disableAllPlugins({ gameId, filenames }));
      setHasChanges(true);
      dispatch(addToast({ type: 'success', message: `Disabled ${filenames.length} plugins` }));
    }
  };

  const handleApplyChanges = async (): Promise<void> => {
    try {
      await dispatch(syncPluginsToFile(gameId)).unwrap();
      setHasChanges(false);
      dispatch(addToast({ type: 'success', message: 'Plugins.txt updated successfully' }));
    } catch (error) {
      dispatch(addToast({ type: 'error', message: `Failed to update Plugins.txt: ${error}` }));
    }
  };

  // Handle ESC key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        <div className={styles.header}>
          <div className={styles.titleSection}>
            <h2>Plugin Manager</h2>
            <span className={styles.gameName}>{gameName}</span>
          </div>
          <button className={styles.closeButton} onClick={onClose} title="Close">
            <svg viewBox="0 0 24 24" fill="currentColor" width="20" height="20">
              <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
            </svg>
          </button>
        </div>

        <div className={styles.toolbar}>
          <div className={styles.searchBox}>
            <svg viewBox="0 0 24 24" fill="currentColor" width="16" height="16">
              <path d="M15.5 14h-.79l-.28-.27C15.41 12.59 16 11.11 16 9.5 16 5.91 13.09 3 9.5 3S3 5.91 3 9.5 5.91 16 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z" />
            </svg>
            <input
              type="text"
              placeholder="Search plugins..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <div className={styles.filters}>
            <button
              className={`${styles.filterButton} ${filterType === 'all' ? styles.active : ''}`}
              onClick={() => setFilterType('all')}
            >
              All ({stats.total})
            </button>
            <button
              className={`${styles.filterButton} ${filterType === 'enabled' ? styles.active : ''}`}
              onClick={() => setFilterType('enabled')}
            >
              Enabled ({stats.enabled})
            </button>
            <button
              className={`${styles.filterButton} ${filterType === 'disabled' ? styles.active : ''}`}
              onClick={() => setFilterType('disabled')}
            >
              Disabled ({stats.disabled})
            </button>
            <span className={styles.filterSeparator}>|</span>
            <button
              className={`${styles.filterButton} ${filterType === 'esm' ? styles.active : ''}`}
              onClick={() => setFilterType('esm')}
            >
              ESM ({stats.esm})
            </button>
            <button
              className={`${styles.filterButton} ${filterType === 'esp' ? styles.active : ''}`}
              onClick={() => setFilterType('esp')}
            >
              ESP ({stats.esp})
            </button>
            <button
              className={`${styles.filterButton} ${filterType === 'esl' ? styles.active : ''}`}
              onClick={() => setFilterType('esl')}
            >
              ESL ({stats.esl})
            </button>
          </div>

          <div className={styles.actions}>
            <button
              className={styles.actionButton}
              onClick={handleScanPlugins}
              disabled={syncing}
              title="Scan for plugins in Data folder"
            >
              <svg viewBox="0 0 24 24" fill="currentColor" width="16" height="16">
                <path d="M21 10.12h-6.78l2.74-2.82c-2.73-2.7-7.15-2.8-9.88-.1-2.73 2.71-2.73 7.08 0 9.79s7.15 2.71 9.88 0C18.32 15.65 19 14.08 19 12.1h2c0 1.98-.88 4.55-2.64 6.29-3.51 3.48-9.21 3.48-12.72 0-3.5-3.47-3.53-9.11-.02-12.58s9.14-3.47 12.65 0L21 3v7.12z" />
              </svg>
              {syncing ? 'Scanning...' : 'Scan'}
            </button>
            <button
              className={styles.actionButton}
              onClick={handleEnableAll}
              disabled={loading || filteredPlugins.every(p => p.enabled)}
              title="Enable all visible plugins"
            >
              Enable All
            </button>
            <button
              className={styles.actionButton}
              onClick={handleDisableAll}
              disabled={loading || filteredPlugins.every(p => !p.enabled)}
              title="Disable all visible plugins"
            >
              Disable All
            </button>
          </div>
        </div>

        <div className={styles.content}>
          {loading ? (
            <div className={styles.loading}>
              <div className={styles.spinner}></div>
              <span>Loading plugins...</span>
            </div>
          ) : plugins.length === 0 ? (
            <div className={styles.empty}>
              <svg viewBox="0 0 24 24" fill="currentColor" width="48" height="48">
                <path d="M14 2H6c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6zm4 18H6V4h7v5h5v11z" />
              </svg>
              <h3>No Plugins Found</h3>
              <p>Click "Scan" to detect plugins in the game's Data folder.</p>
              <button className={styles.primaryButton} onClick={handleScanPlugins}>
                Scan for Plugins
              </button>
            </div>
          ) : filteredPlugins.length === 0 ? (
            <div className={styles.empty}>
              <h3>No Matching Plugins</h3>
              <p>Try adjusting your search or filter.</p>
            </div>
          ) : (
            <div className={styles.pluginList}>
              {filteredPlugins.map((plugin) => (
                <div
                  key={plugin.filename}
                  className={`${styles.pluginRow} ${!plugin.enabled ? styles.disabled : ''}`}
                >
                  <label className={styles.checkbox}>
                    <input
                      type="checkbox"
                      checked={plugin.enabled}
                      onChange={(e) => handleTogglePlugin(plugin.filename, e.target.checked)}
                    />
                    <span className={styles.checkmark}></span>
                  </label>
                  <div className={styles.pluginInfo}>
                    <span className={styles.pluginName}>
                      <span className={`${styles.extension} ${styles[plugin.extension.slice(1)]}`}>
                        {plugin.extension.slice(1).toUpperCase()}
                      </span>
                      {plugin.filename}
                    </span>
                    {plugin.modName && (
                      <span className={styles.modName}>from: {plugin.modName}</span>
                    )}
                  </div>
                  <span className={styles.loadOrder}>#{plugin.loadOrder}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className={styles.footer}>
          <div className={styles.footerInfo}>
            {stats.enabled} / {stats.total} plugins enabled
            {hasChanges && <span className={styles.unsavedBadge}>Unsaved changes</span>}
          </div>
          <div className={styles.footerActions}>
            <button className={styles.secondaryButton} onClick={onClose}>
              Close
            </button>
            <button
              className={styles.primaryButton}
              onClick={handleApplyChanges}
              disabled={!hasChanges || syncing}
            >
              {syncing ? 'Saving...' : 'Apply Changes'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
