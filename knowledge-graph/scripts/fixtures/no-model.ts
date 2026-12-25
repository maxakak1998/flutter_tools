/**
 * Imported for its effect by `pr-fixture.ts`: puts a `claude` that starts no model first on PATH, for this process and
 * every child that inherits it. A test's own fake, put in front of PATH, still wins. Every finished packet a test can
 * run `kg change gate` on comes from `pr-fixture.ts`.
 */
import { delimiter } from 'path';
import { fileURLToPath } from 'url';

export const NO_MODEL_BIN = fileURLToPath(new URL('./no-model', import.meta.url));
if (!(process.env.PATH ?? '').startsWith(`${NO_MODEL_BIN}${delimiter}`)) process.env.PATH = `${NO_MODEL_BIN}${delimiter}${process.env.PATH ?? ''}`;
