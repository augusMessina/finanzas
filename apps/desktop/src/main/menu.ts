import { app, Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron';
import { i18n } from '../shared/i18n/i18n.ts';

/**
 * macOS needs an application menu: without one, ⌘C/⌘V/⌘Q and the other standard shortcuts
 * don't work. Windows and Linux get no menu bar (their editing shortcuts work without one).
 */
export function applyAppMenu(product: string, window: () => BrowserWindow | null): void {
  if (process.platform !== 'darwin') {
    if (app.isPackaged) Menu.setApplicationMenu(null);
    return;
  }
  const t = (key: string, params?: Record<string, string>) => (i18n.t as unknown as (k: string, p?: object) => string)(`main.menu.${key}`, params);
  const template: MenuItemConstructorOptions[] = [
    {
      label: product,
      submenu: [
        { role: 'about', label: t('about', { app: product }) },
        { type: 'separator' },
        {
          label: t('settings'),
          accelerator: 'Command+,',
          click: () => void window()?.webContents.executeJavaScript(`location.hash = '#/ajustes'`),
        },
        { type: 'separator' },
        { role: 'hide', label: t('hide', { app: product }) },
        { role: 'hideOthers', label: t('hideOthers') },
        { role: 'unhide', label: t('showAll') },
        { type: 'separator' },
        { role: 'quit', label: t('quit', { app: product }) },
      ],
    },
    {
      label: t('edit'),
      submenu: [
        { role: 'undo', label: t('undo') },
        { role: 'redo', label: t('redo') },
        { type: 'separator' },
        { role: 'cut', label: t('cut') },
        { role: 'copy', label: t('copy') },
        { role: 'paste', label: t('paste') },
        { role: 'selectAll', label: t('selectAll') },
      ],
    },
    {
      label: t('view'),
      submenu: [
        { role: 'resetZoom', label: t('actualSize') },
        { role: 'zoomIn', label: t('zoomIn') },
        { role: 'zoomOut', label: t('zoomOut') },
        { type: 'separator' },
        { role: 'togglefullscreen', label: t('fullScreen') },
        ...(app.isPackaged ? [] : [{ type: 'separator' } as const, { role: 'reload' } as const, { role: 'toggleDevTools' } as const]),
      ],
    },
    {
      role: 'window',
      label: t('window'),
      submenu: [
        { role: 'minimize', label: t('minimize') },
        { role: 'zoom', label: t('zoom') },
        { type: 'separator' },
        { role: 'close', label: t('close') },
        { role: 'front', label: t('front') },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
