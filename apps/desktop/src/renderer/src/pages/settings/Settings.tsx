import { useTranslation } from 'react-i18next';
import { Navigate, NavLink, Route, Routes } from 'react-router';
import { Appearance } from './Appearance.tsx';
import { CategoriesEditor } from './CategoriesEditor.tsx';
import { DataSettings } from './DataSettings.tsx';
import { Names } from './Names.tsx';
import { Rules } from './Rules.tsx';
import { SyncSettings } from './SyncSettings.tsx';

// Absolute paths on purpose: this page renders inside the "/ajustes/*" splat route, where relative
// links resolve against the full current URL (/ajustes/reglas + "sincronizacion" →
// /ajustes/reglas/sincronizacion), which fell through to the "*" redirect and looped forever.
const BASE = '/ajustes';
const SECTIONS = [
  { to: 'reglas', label: 'settings.nav.rules' },
  { to: 'sincronizacion', label: 'settings.nav.sync' },
  { to: 'categorias', label: 'settings.nav.categories' },
  { to: 'nombres', label: 'settings.nav.names' },
  { to: 'datos', label: 'settings.nav.data' },
  { to: 'apariencia', label: 'settings.nav.appearance' },
] as const;

export function SettingsPage() {
  const { t } = useTranslation();
  return (
    <>
      <h1 className="h1">{t('nav.settings')}</h1>
      <div className="grid items-start gap-6" style={{ gridTemplateColumns: '200px minmax(0, 1fr)' }}>
        <nav aria-label={t('settings.nav.label')} className="sticky top-5 flex flex-col gap-0.5">
          {SECTIONS.map((s) => (
            <NavLink key={s.to} to={`${BASE}/${s.to}`} className={({ isActive }) => `sub ${isActive ? 'active' : ''}`}>
              {t(s.label)}
            </NavLink>
          ))}
        </nav>
        <div className="flex min-w-0 flex-col gap-4">
          <Routes>
            <Route index element={<Navigate to={`${BASE}/reglas`} replace />} />
            <Route path="reglas" element={<Rules />} />
            <Route path="sincronizacion" element={<SyncSettings />} />
            <Route path="categorias" element={<CategoriesEditor />} />
            <Route path="nombres" element={<Names />} />
            <Route path="datos" element={<DataSettings />} />
            <Route path="apariencia" element={<Appearance />} />
            <Route path="*" element={<Navigate to={`${BASE}/reglas`} replace />} />
          </Routes>
        </div>
      </div>
    </>
  );
}
