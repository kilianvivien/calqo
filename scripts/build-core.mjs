// Compiles src-tauri/core to the WebAssembly file the web build loads.
//
//   pnpm core:build    needs Rust; run it after changing src-tauri/core*
//
// The result is committed, so web contributors do not need Rust. A unit test
// compares the source hash written here with the current source.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(root, 'src/lib/core');

/** Hash of everything that decides the compiled output. */
export function coreSourceHash(base = root) {
  const files = ['src-tauri/core', 'src-tauri/core-wasm'].flatMap((folder) =>
    readdirSync(join(base, folder), { recursive: true, withFileTypes: true })
      .filter(
        (entry) =>
          entry.isFile() &&
          /\.(rs|toml|lock)$/.test(entry.name) &&
          // The library's own lock file and tests do not reach the output.
          !/[\\/](target|tests)([\\/]|$)/.test(entry.parentPath) &&
          !(folder.endsWith('core') && entry.name === 'Cargo.lock'),
      )
      .map((entry) => join(entry.parentPath, entry.name)),
  );
  const hash = createHash('sha256');
  for (const file of files.sort()) {
    hash.update(relative(base, file).replaceAll('\\', '/') + '\0');
    hash.update(readFileSync(file, 'utf8').replaceAll('\r\n', '\n') + '\0');
  }
  return hash.digest('hex');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cwd = join(root, 'src-tauri/core-wasm');
  const target = process.env.CARGO_TARGET_DIR ?? join(cwd, 'target');
  execFileSync(
    'cargo',
    ['build', '--release', '--target', 'wasm32-unknown-unknown'],
    {
      cwd,
      stdio: 'inherit',
      env: {
        ...process.env,
        CARGO_TARGET_DIR: target,
        RUSTFLAGS: `-C target-feature=+simd128 --remap-path-prefix=${root}=.`,
      },
    },
  );
  copyFileSync(
    join(target, 'wasm32-unknown-unknown/release/calqo_core_wasm.wasm'),
    join(OUT, 'calqo_core.wasm'),
  );
  writeFileSync(join(OUT, 'source.sha256'), coreSourceHash() + '\n');
}
