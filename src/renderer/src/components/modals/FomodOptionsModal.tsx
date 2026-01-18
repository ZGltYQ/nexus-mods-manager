import { useState, useMemo } from 'react';
import type { FomodConfig, FomodChoice } from '@shared/types';
import styles from './FomodOptionsModal.module.css';

interface FomodOptionsModalProps {
  modId: string;
  modName: string;
  fomodConfig: FomodConfig;
  gameId: string;
  onApply: (modId: string, selectedChoices: string[]) => void;
  onCancel: () => void;
}

export default function FomodOptionsModal({
  modId,
  modName,
  fomodConfig,
  onApply,
  onCancel,
}: FomodOptionsModalProps): JSX.Element {
  // Initialize selection state from fomodConfig choices
  const [selectedChoices, setSelectedChoices] = useState<Set<string>>(() => {
    const initial = new Set<string>();
    fomodConfig.choices.forEach(choice => {
      if (choice.selected || choice.required) {
        initial.add(choice.name);
      }
    });
    return initial;
  });

  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const [isApplying, setIsApplying] = useState(false);

  // Get unique categories from choices
  const categories = useMemo(() => {
    const cats = new Set<string>();
    fomodConfig.choices.forEach(choice => {
      if (choice.category) {
        cats.add(choice.category);
      }
    });
    return Array.from(cats).sort();
  }, [fomodConfig.choices]);

  // Filter choices based on search and category
  const filteredChoices = useMemo(() => {
    return fomodConfig.choices.filter(choice => {
      const matchesSearch = !searchQuery ||
        choice.displayName?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        choice.name.toLowerCase().includes(searchQuery.toLowerCase());
      const matchesCategory = !categoryFilter || choice.category === categoryFilter;
      return matchesSearch && matchesCategory;
    });
  }, [fomodConfig.choices, searchQuery, categoryFilter]);

  // Toggle choice selection
  const toggleChoice = (choice: FomodChoice) => {
    if (choice.required) return; // Can't toggle required choices

    setSelectedChoices(prev => {
      const next = new Set(prev);
      if (next.has(choice.name)) {
        next.delete(choice.name);
      } else {
        next.add(choice.name);
      }
      return next;
    });
  };

  // Handle apply button
  const handleApply = async () => {
    setIsApplying(true);
    onApply(modId, Array.from(selectedChoices));
  };

  // Count selected choices
  const selectedCount = selectedChoices.size;
  const totalCount = fomodConfig.choices.length;

  return (
    <div className={styles.overlay} onClick={isApplying ? undefined : onCancel}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        <div className={styles.header}>
          <div className={styles.headerContent}>
            <h2 className={styles.title}>FOMOD Options</h2>
            <p className={styles.modName}>{modName}</p>
          </div>
          {!isApplying && (
            <button className={styles.closeButton} onClick={onCancel}>
              <svg viewBox="0 0 24 24" fill="currentColor" width="20" height="20">
                <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
              </svg>
            </button>
          )}
        </div>

        <div className={styles.content}>
          {/* Search and filter bar */}
          <div className={styles.filterBar}>
            <div className={styles.searchBox}>
              <svg viewBox="0 0 24 24" fill="currentColor" width="16" height="16">
                <path d="M15.5 14h-.79l-.28-.27C15.41 12.59 16 11.11 16 9.5 16 5.91 13.09 3 9.5 3S3 5.91 3 9.5 5.91 16 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z" />
              </svg>
              <input
                type="text"
                placeholder="Search options..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className={styles.searchInput}
              />
              {searchQuery && (
                <button
                  className={styles.clearSearch}
                  onClick={() => setSearchQuery('')}
                >
                  <svg viewBox="0 0 24 24" fill="currentColor" width="14" height="14">
                    <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
                  </svg>
                </button>
              )}
            </div>

            {categories.length > 1 && (
              <div className={styles.categoryFilters}>
                <button
                  className={`${styles.categoryButton} ${categoryFilter === null ? styles.active : ''}`}
                  onClick={() => setCategoryFilter(null)}
                >
                  All
                </button>
                {categories.map(category => (
                  <button
                    key={category}
                    className={`${styles.categoryButton} ${categoryFilter === category ? styles.active : ''}`}
                    onClick={() => setCategoryFilter(category)}
                  >
                    {category}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Choices list */}
          <div className={styles.choicesList}>
            {filteredChoices.length === 0 ? (
              <div className={styles.noResults}>
                <p>No options match your search</p>
              </div>
            ) : (
              filteredChoices.map(choice => (
                <label
                  key={choice.name}
                  className={`${styles.choiceItem} ${choice.required ? styles.required : ''} ${!choice.hasContent ? styles.empty : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={selectedChoices.has(choice.name)}
                    onChange={() => toggleChoice(choice)}
                    disabled={choice.required || isApplying}
                    className={styles.checkbox}
                  />
                  <div className={styles.choiceContent}>
                    <div className={styles.choiceHeader}>
                      <span className={styles.choiceName}>
                        {choice.displayName || choice.name}
                      </span>
                      <div className={styles.badges}>
                        {choice.required && (
                          <span className={styles.requiredBadge}>Required</span>
                        )}
                        {!choice.hasContent && (
                          <span className={styles.emptyBadge}>Empty</span>
                        )}
                        {choice.category && (
                          <span className={styles.categoryBadge}>{choice.category}</span>
                        )}
                      </div>
                    </div>
                    {choice.description && (
                      <p className={styles.choiceDescription}>{choice.description}</p>
                    )}
                  </div>
                </label>
              ))
            )}
          </div>

          {/* Info note */}
          <div className={styles.note}>
            <svg viewBox="0 0 24 24" fill="currentColor" width="16" height="16">
              <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z" />
            </svg>
            <span>
              Select the options you want to install. Required options cannot be deselected.
              Options are merged in numerical order (later overwrites earlier).
            </span>
          </div>
        </div>

        <div className={styles.footer}>
          <div className={styles.selectionCount}>
            {selectedCount} of {totalCount} options selected
          </div>
          <div className={styles.footerButtons}>
            <button
              className={styles.cancelButton}
              onClick={onCancel}
              disabled={isApplying}
            >
              Cancel
            </button>
            <button
              className={styles.applyButton}
              onClick={handleApply}
              disabled={isApplying || selectedCount === 0}
            >
              {isApplying ? (
                <>
                  <span className={styles.spinner}></span>
                  Applying...
                </>
              ) : (
                <>
                  <svg viewBox="0 0 24 24" fill="currentColor" width="18" height="18">
                    <path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z" />
                  </svg>
                  Apply Options
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
