import 'dotenv/config';
import type {IncomingMessage, ServerResponse} from 'http';
import {createApp, databaseRealtimeEmitter} from '../server/app.ts';
import {initDatabase} from '../server/db.ts';

const app = createApp(databaseRealtimeEmitter);

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  try {
    await initDatabase();
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Unknown error';
    console.error('[LOCKDOC] Database initialization failed:', rawMsg);
    if (!res.headersSent) {
      const missingUri = rawMsg.includes('MONGODB_URI');
      res.statusCode = 503;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          error: missingUri
            ? 'Database is not configured. Set MONGODB_URI (and optional MONGODB_DB_NAME) in Vercel Project Settings -> Environment Variables.'
            : 'Database connection failed. Verify MONGODB_URI in Vercel Environment Variables and allow 0.0.0.0/0 in MongoDB Atlas Network Access.',
        }),
      );
    }
    return;
  }

  // Express apps are standard (req, res) Node.js HTTP request listeners.
  (app as unknown as (r: IncomingMessage, s: ServerResponse) => void)(req, res);
}
