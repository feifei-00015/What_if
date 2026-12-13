import { createServer } from '../backend/server.mjs';
import { createTrialStore } from '../backend/trial-store.mjs';
import { resolve } from 'node:path';

try { process.loadEnvFile(resolve('.env.local')); }
catch (error) { if (error.code !== 'ENOENT') throw error; }

const port = Number(process.env.PORT || 3000);
const trialStore = createTrialStore(resolve('.what-if-trial.json'));
await trialStore.scrubLegacy();
createServer({
  allowedOrigin: `http://127.0.0.1:${port}`,
  serveWeb: true,
  trialStore,
}).listen(port, '127.0.0.1', () => {
  console.log(`What_if 本地测试页：http://127.0.0.1:${port}`);
});
