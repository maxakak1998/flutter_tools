// Test only (reset-notes-and-starts-test, E-2 and E-6): a process of its own that opens the database at argv[2], prints HELD
// and keeps it until it is ended. It has to be a process of its own: the engine's lock is a POSIX record lock, which the
// holding process drops as soon as it closes any descriptor of that file.
import { createStorage } from '../../src/storage/interface.js';

await createStorage('kuzu', process.argv[2]!); // opens and initialises: once, as a second open would replace the first
console.log('HELD');
setInterval(() => {}, 1000);
