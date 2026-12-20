/**
 * After every run (playwright.config.ts globalTeardown): no test password may be left in the artifacts. Every file
 * under the output folder is searched, inside the trace zips too, for the passwords given to the run (E2E_PASSWORD,
 * E2E_DATA_EDITOR_PASSWORD, E2E_ADMIN_PASSWORD), as written and as escaped in JSON. A file holding one is deleted and
 * the run fails, naming the file but never the value.
 */
import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const OUTPUT = fileURLToPath(new URL('../../.browser-test/playwright', import.meta.url));

/** The stored or deflated entries of a zip file (traces), read from its central directory. */
function zipEntries(zip: Buffer): Buffer[] {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) return [];
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const entries: Buffer[] = [];
  for (let i = 0; i < count && zip.readUInt32LE(at) === 0x02014b50; i++) {
    const method = zip.readUInt16LE(at + 10),
      size = zip.readUInt32LE(at + 20),
      nameLength = zip.readUInt16LE(at + 28),
      extraLength = zip.readUInt16LE(at + 30),
      commentLength = zip.readUInt16LE(at + 32),
      local = zip.readUInt32LE(at + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + size);
    try {
      entries.push(method === 8 ? inflateRawSync(data) : data);
    } catch {
      entries.push(data);
    }
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function filesUnder(folder: string): string[] {
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    const path = join(folder, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

export default function artifactCheck() {
  const secrets = [process.env.E2E_PASSWORD, process.env.E2E_DATA_EDITOR_PASSWORD, process.env.E2E_ADMIN_PASSWORD]
    .filter((value): value is string => Boolean(value))
    .flatMap((value) => [value, JSON.stringify(value).slice(1, -1)])
    .map((value) => Buffer.from(value));
  if (!secrets.length) return;
  const leaked: string[] = [];
  for (const file of filesUnder(OUTPUT)) {
    const content = readFileSync(file);
    const parts = file.endsWith('.zip') ? [content, ...zipEntries(content)] : [content];
    if (parts.some((part) => secrets.some((secret) => part.includes(secret)))) {
      leaked.push(relative(OUTPUT, file));
      rmSync(file, { force: true });
    }
  }
  if (leaked.length) throw new Error(`A test password was written to ${leaked.length} artifact(s), now deleted: ${leaked.join(', ')}`);
}
