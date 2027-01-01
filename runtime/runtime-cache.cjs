'use strict';

// Small, durable cache for derived runtime metadata. Secrets, task bodies,
// approval records and file contents must never be written here.
const fs=require('node:fs');
const path=require('node:path');

function createRuntimeCache(filename){
  fs.mkdirSync(path.dirname(filename),{recursive:true});
  const {DatabaseSync}=require('node:sqlite');
  const db=new DatabaseSync(filename);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=NORMAL;
    CREATE TABLE IF NOT EXISTS runtime_cache (
      namespace TEXT NOT NULL,
      cache_key TEXT NOT NULL,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY(namespace, cache_key)
    );
    CREATE INDEX IF NOT EXISTS runtime_cache_updated
      ON runtime_cache(updated_at);
  `);
  const select=db.prepare('SELECT value, updated_at FROM runtime_cache WHERE namespace=? AND cache_key=?');
  const upsert=db.prepare(`INSERT INTO runtime_cache(namespace,cache_key,value,updated_at)
    VALUES(?,?,?,?) ON CONFLICT(namespace,cache_key)
    DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`);
  const remove=db.prepare('DELETE FROM runtime_cache WHERE namespace=? AND cache_key=?');
  const clear=db.prepare('DELETE FROM runtime_cache WHERE namespace=?');
  return {
    get(namespace,key,maxAgeMs=60000){
      const row=select.get(namespace,key);
      if(!row)return null;
      if(!Number.isFinite(maxAgeMs)||Date.now()-row.updated_at>maxAgeMs){
        remove.run(namespace,key);return null;
      }
      try{return JSON.parse(row.value)}catch{remove.run(namespace,key);return null}
    },
    set(namespace,key,value){
      upsert.run(namespace,key,JSON.stringify(value),Date.now());
    },
    delete(namespace,key){remove.run(namespace,key)},
    clear(namespace){clear.run(namespace)},
    close(){db.close()}
  };
}
module.exports={createRuntimeCache};
