import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import '../styles/theme.css';
import { App } from '../App';
import { createClient } from '../api/client';
import { Toasts } from '../components/Toasts';
import { vaultStatusStore } from '../state/vaultStatus';
import { ThemeProvider } from '../theme/ThemeProvider';
import { jobsOf } from '../features/jobs/useJobs';
import { appSocket } from '../ws/context';
import { demoFetch, signIn, startJobs, startVaults } from './api';
import { DemoSocket } from './socket';

// The whole app on the made-up cluster of data.ts, without a server: demo.html#/c/v%3Aprod/core/Pod opens a page.
// The address stays inside the page, so it also works where the page cannot change the browser's address.
globalThis.WebSocket = DemoSocket as unknown as typeof WebSocket;
const start = window.location.hash.slice(1);
const Router = ({ children }: { children: ReactNode }) => (
  <MemoryRouter initialEntries={[start.startsWith('/') ? start : '/']}>{children}</MemoryRouter>
);

const root = createRoot(document.getElementById('root') as HTMLElement);
const render = (visit: number) =>
  root.render(
    <StrictMode key={visit}>
      <ThemeProvider>
        <App client={createClient({ fetch: demoFetch })} router={Router} />
        <Toasts />
      </ThemeProvider>
    </StrictMode>,
  );

startVaults().forEach(vaultStatusStore.getState().set);
jobsOf(appSocket()).store.setState({ jobs: startJobs() });
render(0);
// Signing in leaves for GitHub or Google and comes back to a fresh page; here only the second half happens.
let visits = 0;
document.addEventListener(
  'click',
  (e) => {
    if (!(e.target as Element).closest('a[href^="/auth/"]')) return;
    e.preventDefault();
    signIn();
    render(++visits);
  },
  true,
);
