import {it,expect} from 'vitest';
import {freshDb} from '../../../test/factories';
import {createNotesService} from './notes.service';

it('rejects a stale editor and restores the latest revision with links and history', async()=>{
  const db=freshDb();
  const s=createNotesService(db);
  const n=await s.capture({body:'First'});
  const id=crypto.randomUUID();
  const saved=await s.updateNote(n.id,{body:'Latest',projectIds:[id,id],favorite:true},n.rev);
  await expect(s.updateNote(n.id,{body:'Stale'},n.rev)).rejects.toThrow();
  await s.deleteNote(n.id);
  expect(await s.notes.get(n.id)).toBeUndefined();
  await s.restoreNote(n.id);
  expect(await s.notes.get(n.id)).toMatchObject({body:'Latest',projectIds:[id],favorite:true,history:saved.history});
});
