/** Child process of pr-fixture-copy-test.ts: take one copy, print the golden folder, then end as the argument says (ok | throw | exit1). */
import { makeGoodPacketCopy, goldenTmpFor } from './pr-fixture.js';

const mode = process.argv[2];
const g = await makeGoodPacketCopy({ emptyDiff: true });
console.log(`GOLDEN ${await goldenTmpFor({ emptyDiff: true })}`);
console.log(`COPY ${g.repo.tmp}`);
if (mode === 'throw') throw new Error('child failed on purpose');
if (mode === 'exit1') process.exit(1);
