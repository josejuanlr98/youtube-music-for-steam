import { call } from '@decky/api';
import { translate } from './i18n';
import { showSystemToast } from './notifications';

export interface PluginUpdateStatus {
  currentVersion: string;
  latestVersion: string;
  stagedVersion: string;
  notifiedVersion: string;
  status: 'up_to_date' | 'checking' | 'update_available' | 'downloading' | 'staged_for_restart' | 'error';
  autoUpdate: boolean;
  notifyUpdates: boolean;
  lastChecked: number;
  error: string;
  releaseUrl: string;
  ytdlpVersion: string;
}

const UPDATE_EVENT = 'ytm-plugin-update-refresh';
let cachedStatus: PluginUpdateStatus | null = null;
let sessionNotifiedKey = '';
let listeners: Array<(status: PluginUpdateStatus | null) => void> = [];

export function getCachedPluginUpdateStatus() {
  return cachedStatus;
}

export function addPluginUpdateListener(fn: (status: PluginUpdateStatus | null) => void) {
  listeners.push(fn);
  return () => {
    listeners = listeners.filter(item => item !== fn);
  };
}

function publishStatus(next: PluginUpdateStatus) {
  cachedStatus = next;
  listeners.forEach(fn => fn(next));
  if (!next.notifyUpdates) return;

  if (next.status === 'staged_for_restart' && next.stagedVersion) {
    const key = `staged:${next.stagedVersion}`;
    if (next.notifiedVersion !== key && sessionNotifiedKey !== key) {
      sessionNotifiedKey = key;
      showSystemToast(
        translate('updates.toastReadyTitle', { version: next.stagedVersion }),
        translate('updates.toastReadyBody')
      );
      void call<[string], unknown>('ack_plugin_update_notification', key).catch(() => {});
    }
  } else if (next.status === 'update_available' && !next.autoUpdate && next.latestVersion && next.latestVersion !== next.currentVersion) {
    const key = `available:${next.latestVersion}`;
    if (next.notifiedVersion !== key && sessionNotifiedKey !== key) {
      sessionNotifiedKey = key;
      showSystemToast(
        translate('updates.toastAvailableTitle', { version: next.latestVersion }),
        translate('updates.toastAvailableBody')
      );
      void call<[string], unknown>('ack_plugin_update_notification', key).catch(() => {});
    }
  }
}

export async function pollPluginUpdateStatus(): Promise<PluginUpdateStatus | null> {
  try {
    const next = await call<[], PluginUpdateStatus>('get_plugin_update_status');
    if (next && typeof next.currentVersion === 'string') {
      publishStatus(next);
      return next;
    }
  } catch {}
  return null;
}

export function initPluginUpdater() {
  let alive = true;
  const onRefresh = (event: Event) => {
    if (!alive) return;
    const detail = (event as CustomEvent<PluginUpdateStatus | undefined>).detail;
    if (detail && typeof detail.currentVersion === 'string') publishStatus(detail);
  };
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener(UPDATE_EVENT, onRefresh);
  }
  const initialTimer = setTimeout(() => {
    if (alive) void pollPluginUpdateStatus();
  }, 8000);
  const pollTimer = setInterval(() => {
    if (alive) void pollPluginUpdateStatus();
  }, 15 * 60 * 1000);

  return () => {
    alive = false;
    clearTimeout(initialTimer);
    clearInterval(pollTimer);
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener(UPDATE_EVENT, onRefresh);
    }
    listeners = [];
  };
}
