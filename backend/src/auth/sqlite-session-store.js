import session from 'express-session';
import { database } from '../database.js';

const getSession = database.prepare('SELECT expires_at, data FROM sessions WHERE sid = ?');
const saveSession = database.prepare(`
  INSERT INTO sessions (sid, expires_at, data)
  VALUES (?, ?, ?)
  ON CONFLICT(sid) DO UPDATE SET expires_at = excluded.expires_at, data = excluded.data
`);
const touchSession = database.prepare('UPDATE sessions SET expires_at = ? WHERE sid = ?');
const deleteSession = database.prepare('DELETE FROM sessions WHERE sid = ?');
const deleteExpiredSessions = database.prepare('DELETE FROM sessions WHERE expires_at <= ?');

export class SQLiteSessionStore extends session.Store {
  #writes = 0;

  get(sid, callback) {
    try {
      const row = getSession.get(sid);
      if (!row) return callback(null, null);
      if (row.expires_at <= Date.now()) {
        deleteSession.run(sid);
        return callback(null, null);
      }
      return callback(null, JSON.parse(row.data));
    } catch (error) {
      return callback(error);
    }
  }

  set(sid, value, callback = () => {}) {
    try {
      const expiresAt = value.cookie?.expires
        ? new Date(value.cookie.expires).getTime()
        : Date.now() + (value.cookie?.maxAge ?? 8 * 60 * 60 * 1000);
      saveSession.run(sid, expiresAt, JSON.stringify(value));
      this.#writes += 1;
      if (this.#writes % 100 === 0) deleteExpiredSessions.run(Date.now());
      callback(null);
    } catch (error) {
      callback(error);
    }
  }

  touch(sid, value, callback = () => {}) {
    try {
      const expiresAt = value.cookie?.expires
        ? new Date(value.cookie.expires).getTime()
        : Date.now() + (value.cookie?.maxAge ?? 8 * 60 * 60 * 1000);
      touchSession.run(expiresAt, sid);
      callback(null);
    } catch (error) {
      callback(error);
    }
  }

  destroy(sid, callback = () => {}) {
    try {
      deleteSession.run(sid);
      callback(null);
    } catch (error) {
      callback(error);
    }
  }
}
