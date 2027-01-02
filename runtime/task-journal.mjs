import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';

// Store state only. Commands, output, grants and file contents stay in memory.
export function openJournal(dir){
  mkdirSync(dir,{recursive:true});
  const db=new DatabaseSync(join(dir,'tasks.sqlite'));
  db.exec(`PRAGMA busy_timeout=5000;
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS tasks(project TEXT,id TEXT,kind TEXT,state TEXT,updated INTEGER,PRIMARY KEY(project,id));
    DELETE FROM tasks WHERE updated < (unixepoch()-2592000)*1000 AND state NOT IN ('uncertain','running');
    UPDATE tasks SET state=CASE WHEN state='running' THEN 'uncertain' ELSE 'cancelled' END
      WHERE state IN ('pending','running','queued','preparing');`);
  const save=db.prepare('INSERT OR REPLACE INTO tasks VALUES(?,?,?,?,?)');
  const lookup=db.prepare('SELECT id,kind,state,updated FROM tasks WHERE project=? AND id=?');
  const interrupt=db.prepare("UPDATE tasks SET state=CASE WHEN state='running' THEN 'uncertain' ELSE 'cancelled' END WHERE project=? AND state IN ('pending','queued','running','preparing')");
  return {
    record(project,{id,kind,state}){save.run(project,id,kind||'task',state,Date.now())},
    read(project,id){return lookup.get(project,id)},
    interrupt(project){interrupt.run(project)},
    close(){db.close()}
  };
}
