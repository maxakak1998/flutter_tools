/**
 * Preloaded into a temp daemon (NODE_OPTIONS=--import): while the file KG_TEST_FAIL_AFTER_WRITE names exists, a bead write fails
 * after it has saved: the write of a new bead's module tags throws, and so does the write of an Epic's blockers after its steps.
 * A flag that holds `link` fails the read after a first link of a decision to a bead instead.
 */
import { existsSync, readFileSync } from 'fs';
import { KuzuStorage } from '../../dist/storage/kuzu.js';

const flag = process.env.KG_TEST_FAIL_AFTER_WRITE;
if (flag) {
  const proto = KuzuStorage.prototype;
  const { createChunk, updateChunk, createRelation, listChunks } = proto;
  const forLink = () => existsSync(flag) && readFileSync(flag, 'utf-8') === 'link';
  let created = false;
  let linked = false;
  proto.createChunk = async function (chunk) {
    await createChunk.call(this, chunk);
    created = existsSync(flag) && !forLink();
  };
  proto.updateChunk = async function (id, updates) {
    const keys = Object.keys(updates).join();
    if (created && keys === 'tags' && existsSync(flag)) { created = false; throw new Error('injected: the write after the new bead failed'); }
    if (existsSync(flag) && keys === 'blocked_by' && !forLink()) throw new Error('injected: the write of the Epic failed');
    return updateChunk.call(this, id, updates);
  };
  proto.createRelation = async function (from, to, type, params) {
    await createRelation.call(this, from, to, type, params);
    linked = forLink() && type === 'RELATES_TO' && params?.auto_created === 'false';
  };
  proto.listChunks = async function (...args) {
    if (linked && forLink()) { linked = false; throw new Error('injected: the read after the first link failed'); }
    return listChunks.apply(this, args);
  };
}
