import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { requireAuth } from '../auth/require-auth.js';
import { requireCsrfToken } from '../auth/csrf.js';
import { AssistantProcessorError } from '../assistant/intent-classifier.js';
import {
  conversationBelongsToUser,
  listConversations,
  listMessages,
} from '../assistant/repository.js';
import { processMessage } from '../assistant/service.js';

export const assistantRouter = Router();
assistantRouter.use(requireAuth);

const messageLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler(req, res) {
    res.status(429).json({ error: 'Muitas mensagens. Tente novamente em um minuto.' });
  },
});

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_MESSAGE_LENGTH = 2000;

function normalizedConversationId(value) {
  return typeof value === 'string' && UUID_PATTERN.test(value) ? value.toLowerCase() : null;
}

assistantRouter.get('/status', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({
    engine: 'python-rules',
    modelIntegrated: false,
    conversationHistory: true,
  });
});

assistantRouter.get('/conversations', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ data: listConversations(req.authUser.id) });
});

assistantRouter.get('/conversations/:conversationId/messages', (req, res) => {
  const conversationId = normalizedConversationId(req.params.conversationId);
  if (!conversationId || !conversationBelongsToUser(req.authUser.id, conversationId)) {
    return res.status(404).json({ error: 'Conversa não encontrada.' });
  }
  res.set('Cache-Control', 'no-store');
  return res.json({ data: listMessages(req.authUser.id, conversationId) });
});

assistantRouter.post('/messages', messageLimiter, requireCsrfToken, async (req, res, next) => {
  const message = req.body?.message;
  if (typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ error: 'Informe uma mensagem não vazia.' });
  }
  const normalizedMessage = message.trim();
  if ([...normalizedMessage].length > MAX_MESSAGE_LENGTH) {
    return res.status(400).json({ error: `A mensagem deve ter no máximo ${MAX_MESSAGE_LENGTH} caracteres.` });
  }

  let conversationId;
  if (req.body.conversationId !== undefined) {
    conversationId = normalizedConversationId(req.body.conversationId);
    if (!conversationId) {
      return res.status(400).json({ error: 'Identificador de conversa inválido.' });
    }
  } else {
    conversationId = undefined;
  }

  try {
    const result = await processMessage({
      userId: req.authUser.id,
      message: normalizedMessage,
      conversationId,
    });
    res.set('Cache-Control', 'no-store');
    return res.status(201).json(result);
  } catch (error) {
    if (error.status === 404) return res.status(404).json({ error: 'Conversa não encontrada.' });
    if (error instanceof AssistantProcessorError) {
      return res.status(503).json({
        error: 'O assistente está indisponível. Verifique a instalação do Python e tente novamente.',
        code: error.code,
      });
    }
    return next(error);
  }
});
