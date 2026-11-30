import { readdir, readFile } from "node:fs/promises";
import { deepStrictEqual } from "node:assert";
const installed = new URL("../src/organizations/", import.meta.url);
const source = new URL("../../../src/organizations/", import.meta.url);
const files = (await readdir(source)).sort();
deepStrictEqual((await readdir(installed)).sort(), files);
for (const f of files)
  deepStrictEqual(
    await readFile(new URL(f, source)),
    await readFile(new URL(f, installed)),
    f,
  );
console.log(files.length + " shared source files match.");
