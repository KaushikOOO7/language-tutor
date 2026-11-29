import { LIST_LIMIT, MESSAGE_LIMIT, missingConversation, staleConversation, searchPattern, conversationTitle,
  mapConversation, messagePage, guideMessages } from './guide-store.mjs';

const first = async (db, sql, values) => (await db.query(sql, values)).rows[0];

export class PostgresGuideStore {
  constructor(repository) { this.repository = repository; }

  list(userId, { query, offset }) {
    return this.repository.withClient(async db => {
      const { rows } = await db.query(`SELECT c.* FROM conversations c WHERE c.user_id = $1 AND ($2 = '' OR c.title ILIKE $3 OR EXISTS (
        SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.user_id = c.user_id AND m.content ILIKE $3
      )) ORDER BY c.updated_at DESC, c.id DESC LIMIT $4 OFFSET $5`, [userId, query, searchPattern(query), LIST_LIMIT + 1, offset]);
      return { conversations: rows.slice(0, LIST_LIMIT).map(mapConversation), nextOffset: rows.length > LIST_LIMIT ? offset + LIST_LIMIT : null };
    }, userId);
  }

  get(userId, id, before, language = null) {
    return this.repository.withClient(db => this.read(db, userId, id, before, language), userId);
  }

  async read(db, userId, id, before, language = null) {
    const conversation = await first(db, 'SELECT * FROM conversations WHERE id = $1 AND user_id = $2 FOR SHARE', [id, userId]);
    if (!conversation) throw missingConversation();
    const { rows } = await db.query(`SELECT * FROM messages WHERE conversation_id = $1 AND user_id = $2
      AND position < $3 AND ($4::text IS NULL OR language = $4) ORDER BY position DESC LIMIT $5`,
    [id, userId, before ?? 2147483647, language, MESSAGE_LIMIT + 1]);
    return { conversation: mapConversation(conversation), ...messagePage(rows) };
  }

  rename(userId, id, title) {
    return this.repository.withClient(async db => {
      const row = await first(db, 'UPDATE conversations SET title = $1, updated_at = now() WHERE id = $2 AND user_id = $3 RETURNING *', [title, id, userId]);
      if (!row) throw missingConversation();
      return mapConversation(row);
    }, userId);
  }

  delete(userId, id) {
    return this.repository.withClient(async db => {
      const row = await first(db, 'DELETE FROM conversations WHERE id = $1 AND user_id = $2 RETURNING id', [id, userId]);
      if (!row) throw missingConversation();
    }, userId);
  }

  async requestExists(db, userId, id, requestId) {
    return Boolean(await first(db, "SELECT 1 FROM messages WHERE conversation_id = $1 AND user_id = $2 AND id = $3 AND role = 'user'",
      [id, userId, requestId]));
  }
  hasRequest(userId, id, requestId) {
    return this.repository.withClient(db => this.requestExists(db, userId, id, requestId), userId);
  }

  save(userId, input) {
    const { id, revision, regenerate, language, message, answer, metadata } = input;
    return this.repository.withClient(async db => {
      if (revision === 0) await db.query(`INSERT INTO conversations (id, user_id, title, revision, created_at, updated_at)
        VALUES ($1,$2,$3,0,$4,now()) ON CONFLICT(id) DO NOTHING`, [id, userId, conversationTitle(message), input.createdAt]);
      const row = await first(db, 'SELECT revision FROM conversations WHERE id = $1 AND user_id = $2 FOR UPDATE', [id, userId]);
      if (row && !regenerate && await this.requestExists(db, userId, id, input.requestId)) return this.read(db, userId, id);
      if (!row || row.revision !== revision) throw staleConversation();
      await db.query('UPDATE conversations SET revision = revision + 1, updated_at = now() WHERE id = $1 AND user_id = $2', [id, userId]);
      if (regenerate) {
        const changed = await first(db, "UPDATE messages SET content = $1, metadata = $2, updated_at = now() WHERE id = $3 AND conversation_id = $4 AND user_id = $5 AND role = 'assistant' RETURNING id",
          [answer, JSON.stringify(metadata), regenerate, id, userId]);
        if (!changed) throw staleConversation();
      } else {
        for (const item of guideMessages(input)) {
          await db.query(`INSERT INTO messages (id, user_id, language, role, content, created_at, conversation_id, position, metadata, updated_at)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [item.id, userId, language, item.role, item.content, item.createdAt, id, item.position, item.metadata, item.updatedAt]);
        }
      }
      return this.read(db, userId, id);
    }, userId);
  }
}
