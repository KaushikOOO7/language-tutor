import { randomUUID } from 'node:crypto';
import { AppError } from './errors.mjs';

export const LIST_LIMIT = 20;
export const MESSAGE_LIMIT = 30;
export const missingConversation = () => new AppError(404, 'GUIDE_NOT_FOUND', 'This conversation was not found.');
export const staleConversation = () => new AppError(409, 'GUIDE_CHANGED', 'This conversation changed. Reopen it before sending another message.');
export const searchPattern = query => `%${query.replace(/[\\%_]/g, value => `\\${value}`)}%`;
export const conversationTitle = message => Array.from(message.replace(/\s+/g, ' ').trim()).slice(0, 72).join('');
export const decode = (value, fallback = null) => value == null ? fallback : typeof value === 'string' ? JSON.parse(value) : value;
export const timestamp = value => value instanceof Date ? value.toISOString() : value;
export const mapConversation = row => ({ id: row.id, title: row.title, revision: row.revision, updatedAt: timestamp(row.updated_at), createdAt: timestamp(row.created_at) });
export const mapMessage = row => ({ id: row.id, position: row.position, role: row.role, content: row.content, language: row.language,
  createdAt: timestamp(row.created_at), updatedAt: timestamp(row.updated_at), metadata: decode(row.metadata, {}) });
export function messagePage(rows, limit = MESSAGE_LIMIT) {
  return { messages: rows.slice(0, limit).reverse().map(mapMessage), before: rows.length > limit ? rows[limit - 1].position : null };
}
export function guideMessages({ requestId, revision, message, answer, createdAt, metadata }) {
  const updatedAt = new Date().toISOString();
  return [
    { id: requestId, role: 'user', content: message, position: revision * 2, createdAt, updatedAt: createdAt, metadata: '{}' },
    { id: randomUUID(), role: 'assistant', content: answer, position: revision * 2 + 1, createdAt: updatedAt, updatedAt, metadata: JSON.stringify(metadata) },
  ];
}

export class SQLiteGuideStore {
  constructor(repository) { this.repo = repository; this.db = repository.db; }

  list(userId, { query, offset }) {
    const pattern = searchPattern(query);
    const rows = this.db.prepare(`SELECT c.* FROM conversations c
      WHERE c.user_id = ? AND (? = '' OR lower(c.title) LIKE lower(?) ESCAPE '\\' OR EXISTS (
        SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.user_id = c.user_id AND lower(m.content) LIKE lower(?) ESCAPE '\\'
      )) ORDER BY c.updated_at DESC, c.id DESC LIMIT ? OFFSET ?`).all(userId, query, pattern, pattern, LIST_LIMIT + 1, offset);
    return { conversations: rows.slice(0, LIST_LIMIT).map(mapConversation), nextOffset: rows.length > LIST_LIMIT ? offset + LIST_LIMIT : null };
  }

  get(userId, id, before = null, language = null) {
    const row = this.db.prepare('SELECT * FROM conversations WHERE id = ? AND user_id = ?').get(id, userId);
    if (!row) throw missingConversation();
    const messages = this.db.prepare(`SELECT * FROM messages WHERE conversation_id = ? AND user_id = ?
      AND position < ? AND (? IS NULL OR language = ?) ORDER BY position DESC LIMIT ?`)
      .all(id, userId, before ?? 2147483647, language, language, MESSAGE_LIMIT + 1);
    return { conversation: mapConversation(row), ...messagePage(messages) };
  }

  rename(userId, id, title) {
    const row = this.db.prepare('UPDATE conversations SET title = ?, updated_at = ? WHERE id = ? AND user_id = ? RETURNING *')
      .get(title, new Date().toISOString(), id, userId);
    if (!row) throw missingConversation();
    return mapConversation(row);
  }

  delete(userId, id) {
    if (!this.db.prepare('DELETE FROM conversations WHERE id = ? AND user_id = ?').run(id, userId).changes) throw missingConversation();
  }

  hasRequest(userId, id, requestId) {
    return Boolean(this.db.prepare('SELECT 1 FROM messages WHERE conversation_id = ? AND user_id = ? AND id = ? AND role = ?')
      .get(id, userId, requestId, 'user'));
  }

  save(userId, input) {
    const { id, revision, regenerate, language, message, answer, metadata } = input;
    const updatedAt = new Date().toISOString();
    return this.repo.transaction(() => {
      if (!regenerate && this.hasRequest(userId, id, input.requestId)) return this.get(userId, id);
      if (revision === 0) this.db.prepare(`INSERT INTO conversations (id, user_id, title, revision, created_at, updated_at)
        VALUES (?, ?, ?, 0, ?, ?) ON CONFLICT(id) DO NOTHING`).run(id, userId, conversationTitle(message), input.createdAt, updatedAt);
      const { changes } = this.db.prepare('UPDATE conversations SET revision = revision + 1, updated_at = ? WHERE id = ? AND user_id = ? AND revision = ?')
        .run(updatedAt, id, userId, revision);
      if (!changes) throw staleConversation();
      if (regenerate) {
        const update = this.db.prepare("UPDATE messages SET content = ?, metadata = ?, updated_at = ? WHERE id = ? AND conversation_id = ? AND user_id = ? AND role = 'assistant'")
          .run(answer, JSON.stringify(metadata), updatedAt, regenerate, id, userId);
        if (!update.changes) throw staleConversation();
      } else {
        const insert = this.db.prepare('INSERT INTO messages (id, user_id, language, role, content, created_at, conversation_id, position, metadata, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
        for (const item of guideMessages(input)) insert.run(item.id, userId, language, item.role, item.content, item.createdAt, id, item.position, item.metadata, item.updatedAt);
      }
      return this.get(userId, id);
    });
  }
}
