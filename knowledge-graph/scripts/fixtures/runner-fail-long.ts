// A failing test file with a long output for scripts/run-tests-test.ts: 100 numbered lines, then exit 1.
for (let i = 1; i <= 100; i++) console.error(`long-line-${i}`);
process.exit(1);
