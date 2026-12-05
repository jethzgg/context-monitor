import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const targetDir = path.join(
  os.homedir(),
  '.gemini',
  'config',
  'plugins',
  'context-monitor'
);

async function copyFile(src, dest) {
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.copyFile(src, dest);
}

async function main() {
  await copyFile(
    path.join(rootDir, 'plugin/plugin.json'),
    path.join(targetDir, 'plugin.json')
  );
  await copyFile(
    path.join(rootDir, 'plugin/mcp_config.json'),
    path.join(targetDir, 'mcp_config.json')
  );
  await copyFile(
    path.join(rootDir, 'plugin/assets/logo.svg'),
    path.join(targetDir, 'assets/logo.svg')
  );
  await copyFile(
    path.join(rootDir, 'dist/server.mjs'),
    path.join(targetDir, 'dist/server.mjs')
  );
  await copyFile(
    path.join(rootDir, 'dist/ui/index.html'),
    path.join(targetDir, 'dist/ui/index.html')
  );
  console.log(`Installed context-monitor plugin to ${targetDir}`);
}

main().catch((err) => {
  console.error('Failed to install plugin:', err);
  process.exit(1);
});
