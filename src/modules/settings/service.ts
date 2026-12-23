// settings 域：白名单内的通用偏好读写。
import { badInput } from '../../core/errors/index.js';
import { loadStore, mutateStore } from '../../core/store.js';

export const SETTING_KEYS = ['lang', 'theme', 'aiCommand'];

export async function get() {
  const store = await loadStore();
  return { status: 'ok', settings: store.settings || {} };
}

export async function set({ patch = {} }: { patch?: Record<string, unknown> } = {}) {
  const keys = Object.keys(patch || {});
  if (!keys.length) return { status: 'ok', skipped: true, settings: (await loadStore()).settings };

  const unknown = keys.filter((k) => !SETTING_KEYS.includes(k));
  if (unknown.length) {
    throw badInput(`未知的设置键: ${unknown.join(', ')}（允许: ${SETTING_KEYS.join(', ')}）`);
  }

  const settings = await mutateStore((store) => {
    store.settings = { ...store.settings, ...patch };
    return store.settings;
  });
  return { status: 'ok', settings };
}
