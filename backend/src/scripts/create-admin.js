import { randomUUID } from 'node:crypto';
import { closeDatabase, createUser, getUserByEmail } from '../database.js';
import { hashPassword, isValidEmail, normalizeEmail } from '../auth/passwords.js';

function prompt(question, { secret = false } = {}) {
  const { stdin, stdout } = process;
  if (!stdin.isTTY || typeof stdin.setRawMode !== 'function') {
    return Promise.reject(new Error('Run this command from an interactive terminal.'));
  }

  return new Promise((resolve, reject) => {
    let answer = '';
    let finished = false;

    function cleanup() {
      if (finished) return;
      finished = true;
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdout.write('\n');
    }

    function onData(input) {
      for (const character of input) {
        if (character === '\u0003') {
          cleanup();
          reject(new Error('Setup cancelled.'));
          return;
        }
        if (character === '\r' || character === '\n') {
          cleanup();
          resolve(answer);
          return;
        }
        if (character === '\u007f' || character === '\b') {
          if (answer.length) {
            answer = Array.from(answer).slice(0, -1).join('');
            if (!secret) stdout.write('\b \b');
          }
          continue;
        }
        if (character === '\u0015') {
          if (!secret) stdout.write('\b \b'.repeat(Array.from(answer).length));
          answer = '';
          continue;
        }
        if (character >= ' ' && character !== '\u007f') {
          answer += character;
          if (!secret) stdout.write(character);
        }
      }
    }

    stdout.write(question);
    stdin.setEncoding('utf8');
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on('data', onData);
  });
}

async function createAdmin() {
  const name = (await prompt('Administrator name: ')).trim();
  const email = normalizeEmail(await prompt('Administrator email: '));
  if (!name || name.length > 80) throw new Error('Name must contain 1 to 80 characters.');
  if (!isValidEmail(email)) throw new Error('Enter a valid email address.');
  if (getUserByEmail(email)) throw new Error('An account with that email already exists.');

  const password = await prompt('Password (at least 12 characters): ', { secret: true });
  const confirmation = await prompt('Confirm password: ', { secret: true });
  if (Array.from(password).length < 12 || Buffer.byteLength(password, 'utf8') > 1024) {
    throw new Error('Password must contain at least 12 characters and no more than 1024 bytes.');
  }
  if (password !== confirmation) throw new Error('Passwords do not match.');

  const passwordHash = await hashPassword(password);
  createUser({ id: randomUUID(), email, name, passwordHash });
  console.log('Administrator account created.');
}

try {
  await createAdmin();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  closeDatabase();
}
