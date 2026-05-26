import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

function readEnv(loaded, name, legacyName, fallback = '') {
  return process.env[name]
    ?? loaded[name]
    ?? (legacyName ? process.env[legacyName] ?? loaded[legacyName] : undefined)
    ?? fallback;
}

export default defineConfig(({ mode }) => {
  const loaded = loadEnv(mode, process.cwd(), '');
  const apiPort = readEnv(loaded, 'HERMES_ANI_API_PORT', 'HERMES_ROOM_API_PORT', '5733');
  const allowedHosts = readEnv(loaded, 'HERMES_ANI_ALLOWED_HOSTS', 'HERMES_ROOM_ALLOWED_HOSTS', '')
    .split(',')
    .map((host) => host.trim())
    .filter(Boolean);

  return {
    plugins: [react()],
    server: {
      host: readEnv(loaded, 'HERMES_ANI_WEB_HOST', 'HERMES_ROOM_WEB_HOST', '127.0.0.1'),
      ...(allowedHosts.length ? { allowedHosts } : {}),
      proxy: {
        '/api': `http://127.0.0.1:${apiPort}`,
      },
    },
  };
});
