import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';

dotenv.config();

const rawUrl = process.env['DATABASE_URL'];
if (!rawUrl) {
  throw new Error('DATABASE_URL must be set in environment variables.');
}

const isLocal = rawUrl.includes('localhost') || rawUrl.includes('127.0.0.1');
const databaseUrl =
  isLocal || rawUrl.includes('sslmode=')
    ? rawUrl
    : `${rawUrl}${rawUrl.includes('?') ? '&' : '?'}sslmode=require`;

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials: {
    url: databaseUrl,
  },
  verbose: true,
});
