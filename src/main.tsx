import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import '@fontsource-variable/mona-sans/wght.css';
import './index.css';
import App from './App.tsx';
import { choosePlatform, platform } from './platform/index.ts';

await choosePlatform();

// Makes the site work offline. The phone app already has its files, and a new
// version waits until the site is next opened, so it can't interrupt a ride.
if (platform.kind === 'web') registerSW();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
