import { existsSync } from 'node:fs';
if (existsSync('.env')) process.loadEnvFile('.env');
const e = process.env;
const port = Number(e.PORT || 3000);
export const config = {
  port,
  host: e.HOST || '127.0.0.1',
  dataDir: e.DATA_DIR || 'data',
  publicUrl: (e.PUBLIC_URL || `http://127.0.0.1:${port}`).replace(/\/+$/, ''),
  signups: e.SIGNUPS === 'open' ? 'open' : 'first',
  aiKey: e.ANTHROPIC_API_KEY || '',
  model: e.AI_MODEL || 'claude-sonnet-5-6',
  zernioApi: e.ZERNIO_API || 'https://api.zernio.com/v2',
  zernioWeb: e.ZERNIO_WEB || 'https://zernio.com',
  demo: e.DEMO === '1',
};
