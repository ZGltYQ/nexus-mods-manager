import { Outlet } from 'react-router-dom';
import { useAppSelector } from '../../store/hooks';
import Sidebar from './Sidebar';
import Header from './Header';
import ToastContainer from '../toast/Toast';
import styles from './MainLayout.module.css';

export default function MainLayout(): JSX.Element {
  const sidebarCollapsed = useAppSelector((state) => state.ui.sidebarCollapsed);

  return (
    <div className={styles.layout}>
      <Sidebar collapsed={sidebarCollapsed} />
      <div className={styles.mainContent}>
        <Header />
        <main className={styles.content}>
          <Outlet />
        </main>
      </div>
      <ToastContainer />
    </div>
  );
}
