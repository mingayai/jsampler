import path from 'node:path';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import { createApplication, createServerConfig } from './server/app.js';
import { ImportService } from './server/import-service.js';

const rootDirectory = path.dirname(fileURLToPath(import.meta.url));

try {
  loadEnvFile(path.join(rootDirectory, '.env'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const config = createServerConfig(process.env, rootDirectory);
const importService = new ImportService(config);
const app = createApplication({ config, importService });

const server = app.listen(config.port, config.host, () => {
  console.log(`JSampler listening on http://${config.host}:${config.port}`);
  console.log(`YouTube import: ${config.youtubeEnabled ? 'enabled' : 'disabled'}`);
});

async function shutdown() {
  importService.close();
  server.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
