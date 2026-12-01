#!/usr/bin/env node
/**
 * バージョンを 0.1 刻みでカウントアップするユーティリティ
 * Usage: node scripts/bump-version.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataPath = path.join(root, 'js', 'data.js');
const swPath = path.join(root, 'sw.js');
const manifestPath = path.join(root, 'manifest.webmanifest');
const htmlPath = path.join(root, 'index.html');

const dataSrc = fs.readFileSync(dataPath, 'utf8');
const match = dataSrc.match(/version:\s*'(\d+\.\d+)'/);
if (!match) {
  console.error('Current version not found in js/data.js');
  process.exit(1);
}

const current = match[1];
const tenths = Math.round(parseFloat(current) * 10);
const next = ((tenths + 1) / 10).toFixed(1);

fs.writeFileSync(dataPath, dataSrc.replace(/version:\s*'\d+\.\d+'/, `version: '${next}'`));

const swSrc = fs.readFileSync(swPath, 'utf8');
fs.writeFileSync(swPath, swSrc.replace(/APP_VERSION\s*=\s*'\d+\.\d+'/, `APP_VERSION = '${next}'`));

const manifestObj = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
manifestObj.version = next;
fs.writeFileSync(manifestPath, JSON.stringify(manifestObj, null, 2) + '\n');

const htmlSrc = fs.readFileSync(htmlPath, 'utf8');
fs.writeFileSync(
  htmlPath,
  htmlSrc
    .replace(/(<title>八重山生き物図鑑 v)\d+\.\d+/, `$1${next}`)
    .replace(/(data-app-version>v)\d+\.\d+/g, `$1${next}`)
);

console.log(`Version bumped: v${current} -> v${next}`);
