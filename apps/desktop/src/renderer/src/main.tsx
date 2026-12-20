import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router';
import { App } from './App.tsx';
import { queryClient } from './lib/api.ts';
import { initLocale } from './lib/locale.ts';
import { initScrollbars } from './lib/scrollbars.ts';
import { i18n } from '../../shared/i18n/i18n.ts';
import './index.css';

// Main sets nativeTheme.themeSource from the theme setting, which drives prefers-color-scheme.
const dark = window.matchMedia('(prefers-color-scheme: dark)');
const applyTheme = () => document.documentElement.classList.toggle('light', !dark.matches);
applyTheme();
dark.addEventListener('change', applyTheme);
initScrollbars();

void initLocale().then(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={queryClient}>
          <HashRouter>
            <App />
          </HashRouter>
        </QueryClientProvider>
      </I18nextProvider>
    </StrictMode>,
  ),
);
