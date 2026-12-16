import { access } from 'node:fs/promises';
import { once } from 'node:events';
import { createPool, verifySchema } from './db.js';
import { createHostedServer, hostedConfig } from './http.js';

let pool;
try {
  const config = hostedConfig();
  await access('dist/index.html');
  pool = createPool();
  await verifySchema(pool);
  const server = createHostedServer(pool,config);
  server.listen(config.port,config.host);
  await once(server,'listening');
  console.log(`Udon Hosted: listening on ${config.host}:${config.port}`);
  const close = () => server.close(() => void pool.end());
  process.once('SIGINT',close);
  process.once('SIGTERM',close);
} catch (error) {
  await pool?.end();
  console.error(error.code ? `Udon Hosted startup failed (${error.code}); check database, migration, build and listen port.` : error.message);
  process.exitCode = 1;
}
