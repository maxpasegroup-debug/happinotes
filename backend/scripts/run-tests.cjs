#!/usr/bin/env node
const { spawnSync } = require('node:child_process');
const { readdirSync } = require('node:fs');
const { join } = require('node:path');

const testDir = join(__dirname, '..', 'test');
const testFiles = readdirSync(testDir)
  .filter((name) => name.endsWith('.test.cjs'))
  .sort()
  .map((name) => join('test', name));

const canDisableIsolation = process.allowedNodeEnvironmentFlags?.has('--test-isolation=none');
const useSingleProcessMode = process.platform === 'win32' && canDisableIsolation;
const args = ['--test'];

if (useSingleProcessMode) {
  args.push('--test-isolation=none');
}

args.push(...testFiles);
const result = spawnSync(process.execPath, args, { stdio: 'inherit' });

if (result.error) {
  console.error(`Unable to start Node test runner: ${result.error.message}`);
  process.exit(1);
}

if (typeof result.status === 'number') {
  process.exit(result.status);
}

process.exit(1);
