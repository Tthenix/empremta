import { config } from './config.js';
import { app } from './app.js';
import { db } from './db.js';
import { startEventIndexer } from './eventIndexer.js';

const indexer = startEventIndexer({ db });
if (indexer) {
  console.log(`Indexador de eventos del contrato ${config.routesContractId} cada ${config.eventsPollMs} ms`);
}

app.listen(config.port, () => {
  console.log(`API escuchando en http://localhost:${config.port} (${config.network})`);
});
