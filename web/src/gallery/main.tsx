import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles/theme.css';
import { DIRECTION_IDS, type DirectionId } from '../theme/directions';
import { ThemeProvider } from '../theme/ThemeProvider';
import { Gallery } from './Gallery';

const asked = new URLSearchParams(window.location.search).get('direction');
const direction = DIRECTION_IDS.find((id: DirectionId) => id === asked);

const root = document.getElementById('root');
if (!root) {
  throw new Error('missing #root element');
}
createRoot(root).render(
  <StrictMode>
    <ThemeProvider direction={direction}>
      <Gallery />
    </ThemeProvider>
  </StrictMode>,
);
