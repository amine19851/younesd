import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const targetDir = path.join(rootDir, 'bin', 'win-x64');
const targetFile = path.join(targetDir, 'node.exe');

fs.mkdirSync(targetDir, { recursive: true });

if (process.platform === 'win32') {
  const sourceNode = process.execPath;
  console.log(`[prepare-bin] Copying host node.exe from ${sourceNode} to ${targetFile}...`);
  fs.copyFileSync(sourceNode, targetFile);
  const sizeMb = (fs.statSync(targetFile).size / 1024 / 1024).toFixed(1);
  console.log(`[prepare-bin] Successfully copied node.exe (${sizeMb} MB)`);
} else {
  console.log(
    `[prepare-bin] Non-windows platform (${process.platform}), skipping local node.exe copy.`
  );
}
