import { spawn } from 'node:child_process';

const children = [];
let stopping = false;
let exitCode = 0;
let exitedChildren = 0;

function start(name, args) {
  const child = spawn(process.execPath, args, {
    env: process.env,
    stdio: 'inherit'
  });
  children.push(child);

  child.on('error', (error) => {
    console.error(`${name} failed to start`, error);
    stop('SIGTERM', 1);
  });
  child.on('exit', (code, signal) => {
    exitedChildren += 1;
    if (!stopping) {
      console.error(
        `${name} exited unexpectedly (${signal || `code ${code ?? 1}`})`
      );
      stop('SIGTERM', code || 1);
    }
    if (exitedChildren === children.length) process.exit(exitCode);
  });
  return child;
}

function stop(signal, code = 0) {
  if (stopping) return;
  stopping = true;
  exitCode = code;
  for (const child of children) {
    if (!child.killed) child.kill(signal);
  }
}

start('PO-token provider', ['/opt/bgutil/build/main.js']);
start('JSampler', ['server.js']);

process.on('SIGINT', () => stop('SIGINT'));
process.on('SIGTERM', () => stop('SIGTERM'));
