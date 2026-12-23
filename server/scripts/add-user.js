#!/usr/bin/env node
/**
 * Adds or updates a TraceLens sign-in account.
 *
 *   npm run user:add -- <email> [name] [role]       (asks for the password)
 *   TL_PASSWORD=... npm run user:add -- <email>      (non-interactive)
 *
 * Only a scrypt hash is written to data/users.json — never the password.
 */
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { randomBytes, scryptSync } = require('crypto');

const FILE = path.resolve(__dirname, '..', process.env.USERS_FILE || 'data/users.json');

const hash = (password) => {
  const salt = randomBytes(16);
  const key = scryptSync(password.normalize('NFKC'), salt, 64, { N: 16384, r: 8, p: 1 });
  return ['scrypt', 16384, 8, 1, salt.toString('base64'), key.toString('base64')].join('$');
};

/** Reads a line without echoing it. */
const askHidden = (question) =>
  new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const write = rl._writeToOutput.bind(rl);
    rl._writeToOutput = (s) => write(s.startsWith(question) ? s : '');
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });

(async () => {
  const [email, name, role] = process.argv.slice(2);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    console.error('Usage: npm run user:add -- <email> [name] [role]');
    process.exit(1);
  }
  const password = process.env.TL_PASSWORD || (await askHidden(`Password for ${email}: `));
  if (!password || password.length < 6) {
    console.error('The password must be at least 6 characters.');
    process.exit(1);
  }

  const data = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : { users: [] };
  const users = data.users || [];
  const existing = users.find((u) => u.email.toLowerCase() === email.toLowerCase());
  const record = {
    email: email.toLowerCase(),
    name: name || (existing && existing.name) || email.split('@')[0],
    role: role || (existing && existing.role) || 'admin',
    passwordHash: hash(password),
  };
  if (existing) Object.assign(existing, record);
  else users.push(record);

  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify({ users }, null, 2) + '\n');
  console.log(`${existing ? 'Updated' : 'Added'} ${record.email} in ${FILE}`);
})();
