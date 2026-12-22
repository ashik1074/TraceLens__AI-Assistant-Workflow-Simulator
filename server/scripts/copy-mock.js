/* Copies the bundled sample logs (one folder per service) into dist/ so `npm start` can serve demo mode. */
const fs = require('fs');
const path = require('path');

const from = path.resolve(__dirname, '../src/mock');
const to = path.resolve(__dirname, '../dist/mock');

fs.rmSync(to, { recursive: true, force: true });
fs.cpSync(from, to, { recursive: true });

let count = 0;
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) walk(path.join(dir, entry.name));
    else count += 1;
  }
};
walk(to);
console.log(`[build] copied ${count} sample log file(s) to dist/mock`);
