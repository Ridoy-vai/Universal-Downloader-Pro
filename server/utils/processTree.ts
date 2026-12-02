import { spawn, type ChildProcess } from 'node:child_process';

function isRunning(child: ChildProcess): boolean {
  return child.exitCode === null && child.signalCode === null;
}

function waitForClose(child: ChildProcess): Promise<void> {
  if (!isRunning(child)) return Promise.resolve();
  return new Promise((resolve) => {
    child.once('close', () => resolve());
  });
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function signalProcessGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(process.platform === 'win32' ? pid : -pid, signal);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ESRCH') throw err;
  }
}

async function terminateWindowsProcessTree(child: ChildProcess): Promise<void> {
  const pid = child.pid;
  if (!pid) {
    child.kill('SIGTERM');
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const taskkill = spawn('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore',
    });
    const verifyStopped = async (failure: Error) => {
      if (!isRunning(child)) {
        resolve();
        return;
      }
      await Promise.race([waitForClose(child), wait(500)]);
      if (!isRunning(child)) resolve();
      else reject(failure);
    };
    taskkill.once('error', (err) => {
      void verifyStopped(new Error(`Unable to launch taskkill for process ${pid}: ${err.message}`));
    });
    taskkill.once('close', (code) => {
      if (code === 0 || !isRunning(child)) resolve();
      else {
        void verifyStopped(
          new Error(`taskkill could not terminate process tree ${pid} (exit code ${code}).`)
        );
      }
    });
  });
}

export async function terminateProcessTree(child: ChildProcess): Promise<void> {
  if (!isRunning(child)) return;
  const closed = waitForClose(child);
  const pid = child.pid;

  if (pid && process.platform === 'win32') {
    await terminateWindowsProcessTree(child);
  } else if (pid) {
    signalProcessGroup(pid, 'SIGTERM');
  } else {
    child.kill('SIGTERM');
  }

  if (!isRunning(child)) return;
  await Promise.race([closed, wait(1500)]);
  if (!isRunning(child)) return;

  if (pid) {
    try {
      signalProcessGroup(pid, 'SIGKILL');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ESRCH') throw err;
      child.kill('SIGKILL');
    }
  } else {
    child.kill('SIGKILL');
  }

  await Promise.race([closed, wait(5000)]);
  if (isRunning(child)) {
    throw new Error(`Process ${pid ?? 'without a PID'} did not stop after force termination.`);
  }
}
