import 'fake-indexeddb/auto';
import { setDB, MyScribeDB } from '@/storage/db';

/** 每个用例前重建空库 */
export async function freshDB(name = `myscribe-test-${Math.random().toString(36).slice(2)}`): Promise<MyScribeDB> {
  const db = new MyScribeDB(name);
  setDB(db);
  await db.open();
  return db;
}
