'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const electronPath = require('electron');

const entry = path.join(__dirname, 'e2e-main.js');
const resultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cleanmark-e2e-result-'));
const resultFile = path.join(resultDir, 'result.json');

function cleanup() {
  fs.rmSync(resultDir, { recursive: true, force: true });
}

function finishFromResult(fallbackCode) {
  let ok = false;
  if (fs.existsSync(resultFile)) {
    try {
      const data = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
      if (data.ok) {
        console.log(data.message || '✓ app E2E passed');
        ok = true;
      } else {
        console.error('✗ app E2E failed:\n' + (data.error || 'Unknown error'));
      }
    } catch (error) {
      console.error('✗ Failed to parse E2E result:', error);
    }
  } else if (fallbackCode !== 0) {
    console.error(`✗ app E2E exited with code ${fallbackCode} without writing result`);
  }
  cleanup();
  process.exit(ok ? 0 : 1);
}

let child;
if (process.platform === 'darwin') {
  const electronApp = path.resolve(electronPath, '..', '..', '..');
  child = spawn(
    'open',
    ['-n', '-W', '-g', '-a', electronApp, '--args', entry, `--result-file=${resultFile}`],
    {
      cwd: path.resolve(__dirname, '..'),
      stdio: 'inherit',
    }
  );
} else {
  child = spawn(electronPath, [entry, `--result-file=${resultFile}`], {
    cwd: path.resolve(__dirname, '..'),
    stdio: 'inherit',
  });
}

const timeout = setTimeout(() => {
  console.error('✗ app E2E timed out after 45s');
  child.kill('SIGKILL');
  cleanup();
  process.exit(1);
}, 45000);

child.on('exit', (code, signal) => {
  clearTimeout(timeout);
  if (signal) {
    console.error(`✗ app E2E exited via signal ${signal}`);
    cleanup();
    process.exit(1);
  }
  finishFromResult(code == null ? 1 : code);
});
