import { createApp } from './app.js';

const { PORT = 4400, HOST = '127.0.0.1', DATA_DIR = './data', PUBLIC_URL = '', SETUP_CODE = '' } = process.env;
const app = createApp({ dataDir: DATA_DIR, publicUrl: PUBLIC_URL, setupCode: SETUP_CODE });
app.server.listen(+PORT, HOST, () => console.log(`Drawloom is running at ${PUBLIC_URL || `http://localhost:${PORT}`}`));
let closing = false;

for (const s of ['SIGINT', 'SIGTERM'])
  process.on(s, () => {
    if (closing) return;
    closing = true;
    app.close();
    process.exit(0);
  });
