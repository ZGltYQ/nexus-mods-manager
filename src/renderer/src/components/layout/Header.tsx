import { useAppDispatch, useAppSelector } from '../../store/hooks';
import { toggleSidebar } from '../../store/slices/uiSlice';
import LoginButton from '../auth/LoginButton';
import styles from './Header.module.css';

export default function Header(): JSX.Element {
  const dispatch = useAppDispatch();
  const { activeGameId, managed } = useAppSelector((state) => state.games);
  const activeGame = managed.find((g) => g.id === activeGameId);

  return (
    <header className={styles.header}>
      <div className={styles.left}>
        <button
          className={styles.menuButton}
          onClick={() => dispatch(toggleSidebar())}
          aria-label="Toggle sidebar"
        >
          <svg viewBox="0 0 24 24" fill="currentColor" width="20" height="20">
            <path d="M3 18h18v-2H3v2zm0-5h18v-2H3v2zm0-7v2h18V6H3z" />
          </svg>
        </button>
        {activeGame && (
          <div className={styles.breadcrumb}>
            <span className={styles.gameName}>{activeGame.name}</span>
          </div>
        )}
      </div>

      <div className={styles.right}>
        <LoginButton />
      </div>
    </header>
  );
}
