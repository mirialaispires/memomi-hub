import { randomUUID } from 'node:crypto';
import { database } from '../database.js';

const now = () => new Date().toISOString();

export function conversationBelongsToUser(userId, conversationId) {
  return Boolean(database.prepare(`
    SELECT 1 FROM assistant_conversations WHERE user_id = ? AND id = ?
  `).get(userId, conversationId));
}

export function listConversations(userId) {
  return database.prepare(`
    SELECT id, created_at AS createdAt, updated_at AS updatedAt
    FROM assistant_conversations
    WHERE user_id = ?
    ORDER BY updated_at DESC
    LIMIT 50
  `).all(userId);
}

export function listMessages(userId, conversationId) {
  return database.prepare(`
    SELECT message.id, message.role, message.content, message.created_at AS createdAt,
      CASE WHEN interaction.requires_human = 1 THEN 1 ELSE 0 END AS requiresHuman
    FROM assistant_messages AS message
    LEFT JOIN assistant_interactions AS interaction
      ON interaction.user_id = message.user_id
      AND interaction.conversation_id = message.conversation_id
      AND interaction.message_id = message.id
    WHERE message.user_id = ? AND message.conversation_id = ?
    ORDER BY message.created_at, message.rowid
  `).all(userId, conversationId);
}

export function saveInteraction({ userId, conversationId, userText, answer, intent, requiresHuman }) {
  const timestamp = now();
  const userMessageId = randomUUID();
  const assistantMessageId = randomUUID();
  const intentId = randomUUID();
  const interactionId = randomUUID();

  const save = database.transaction(() => {
    database.prepare(`
      INSERT INTO assistant_conversations (id, user_id, created_at, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id, id) DO UPDATE SET updated_at = excluded.updated_at
    `).run(conversationId, userId, timestamp, timestamp);

    const insertMessage = database.prepare(`
      INSERT INTO assistant_messages (id, user_id, conversation_id, role, content, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    insertMessage.run(userMessageId, userId, conversationId, 'user', userText, timestamp);
    insertMessage.run(assistantMessageId, userId, conversationId, 'assistant', answer, timestamp);

    database.prepare(`
      INSERT INTO assistant_intents (id, user_id, conversation_id, message_id, intent, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(intentId, userId, conversationId, userMessageId, intent, timestamp);

    database.prepare(`
      INSERT INTO assistant_interactions
        (id, user_id, conversation_id, message_id, intent_id, source, requires_human, created_at)
      VALUES (?, ?, ?, ?, ?, 'rules', ?, ?)
    `).run(interactionId, userId, conversationId, userMessageId, intentId, Number(requiresHuman), timestamp);
  });
  save();

  return {
    conversationId,
    userMessage: { id: userMessageId, role: 'user', content: userText, createdAt: timestamp },
    assistantMessage: { id: assistantMessageId, role: 'assistant', content: answer, createdAt: timestamp },
  };
}
