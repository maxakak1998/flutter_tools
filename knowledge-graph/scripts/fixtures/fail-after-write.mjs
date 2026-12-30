/**
 * Preloaded into a temp daemon (NODE_OPTIONS=--import): while the file KG_TEST_FAIL_AFTER_WRITE names exists, a bead write fails
 * after it has saved: the write of a new bead's module tags throws, and so does the write of an Epic's blockers after its steps.
 */
import { existsSync } from 'fs';
import { KuzuStorage } from '../../dist/storage/kuzu.js';

const flag = process.env.KG_TEST_FAIL_AFTER_WRITE;
if (flag) {
  const proto = KuzuStorage.prototype;
  const { createChunk, updateChunk } = proto;
  let created = false;
  proto.createChunk = async function (chunk) {
    await createChunk.call(this, chunk);
    created = existsSync(flag);
  };
  proto.updateChunk = async function (id, updates) {
    const keys = Object.keys(updates).join();
    if (created && keys === 'tags' && existsSync(flag)) { created = false; throw new Error('injected: the write after the new bead failed'); }
    if (existsSync(flag) && keys === 'blocked_by') throw new Error('injected: the write of the Epic failed');
    return updateChunk.call(this, id, updates);
  };
}
