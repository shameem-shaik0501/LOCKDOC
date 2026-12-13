import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import {fileURLToPath} from 'url';
import {createApp, databaseRealtimeEmitter} from './server/app.ts';
import {initDatabase} from './server/db.ts';
import {RealtimeHub} from './server/realtime.ts';

const PORT = Number(process.env.PORT) || 3000;

export {createApp, databaseRealtimeEmitter};

// Export a serverless-ready Express app instance without binding to a port
export const app = createApp(databaseRealtimeEmitter);
export default app;

export async function startServer() {
  await initDatabase();

  const hub = new RealtimeHub();
  const localApp = createApp(hub);
  const httpServer = http.createServer(localApp);
  hub.attach(httpServer);

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    localApp.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    localApp.use(express.static(distDir));
    localApp.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`LOCKDOC server running on http://0.0.0.0:${PORT}`);
  });

  return httpServer;
}

const isDirectExecution =
  !process.env.VERCEL &&
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  startServer().catch((err) => {
    console.error('Failed to start LOCKDOC server:', err);
    process.exit(1);
  });
}
