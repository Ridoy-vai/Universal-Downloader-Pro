import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { test } from 'node:test';
import { terminateProcessTree } from './processTree';

function isProcessRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ESRCH') return false;
    throw err;
  }
}

test('terminates the parent and its spawned child process', { timeout: 15_000 }, async () => {
  const childScript =
    "const { spawn } = require('node:child_process'); " +
    "const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); " +
    "console.log(child.pid); setInterval(() => {}, 1000);";
  const parent = spawn(process.execPath, ['-e', childScript], {
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  let output = '';
  parent.stdout?.on('data', (chunk: Buffer) => {
    output += chunk.toString();
  });

  try {
    while (!output.includes('\n')) await once(parent.stdout!, 'data');
    const childPid = Number(output.trim().split(/\s+/)[0]);
    assert.ok(Number.isInteger(childPid) && childPid > 0);

    await terminateProcessTree(parent);
    assert.equal(parent.exitCode === null && parent.signalCode === null, false);

    const deadline = Date.now() + 3000;
    while (isProcessRunning(childPid) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(isProcessRunning(childPid), false, 'spawned child process should be terminated');
  } finally {
    if (parent.exitCode === null && parent.signalCode === null) {
      await terminateProcessTree(parent);
    }
  }
});
