import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/theme.css';
import { App } from './App';
import { Toasts } from './components/Toasts';
import { ThemeProvider } from './theme/ThemeProvider';

const root = document.getElementById('root');
if (!root) {
  throw new Error('missing #root element');
}
createRoot(root).render(
  <StrictMode>
    <ThemeProvider>
      <App />
      <Toasts />
    </ThemeProvider>
  </StrictMode>,
);
