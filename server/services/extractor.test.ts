import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { getDirectorySizeBytes } from './extractor';

test('Render Free storage accounting includes nested files in the job directory', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ud-extractor-size-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const nestedDirectory = path.join(directory, 'fragments');
  fs.mkdirSync(nestedDirectory);
  fs.writeFileSync(path.join(directory, 'video.part'), Buffer.alloc(7));
  fs.writeFileSync(path.join(nestedDirectory, 'audio.part'), Buffer.alloc(11));

  assert.equal(getDirectorySizeBytes(directory), 18);
});
