import { AppError } from './errors.mjs';
import { guideContext, guideMetadata, guideReply } from './agents/linguaguide.mjs';
import { staleConversation } from './guide-store.mjs';

const uuid = (value, label) => {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    throw new AppError(400, 'INVALID_GUIDE_ID', `${label} must be a UUID.`);
  }
  return value.toLowerCase();
};
const number = (value, label, fallback = 0) => {
  const output = value == null ? fallback : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isInteger(output) || output < 0 || output > 1000000000) throw new AppError(400, 'INVALID_GUIDE_INPUT', `Invalid ${label}.`);
  return output;
};

export async function handleGuide({ url, method, store, userId, profile, ai, capabilities, body, signal, limit, text, pendingReplies }) {
  const route = url.pathname.slice('/api/guide/'.length);
  if (method === 'GET' && route === 'conversations') {
    const query = url.searchParams.get('q')?.trim() || '';
    if (query.length > 120) throw new AppError(400, 'INVALID_GUIDE_INPUT', 'Search must contain at most 120 characters.');
    return store.list(userId, { query, offset: number(url.searchParams.get('offset'), 'offset') });
  }
  if (method === 'GET' && route === 'messages') {
    return store.get(userId, uuid(url.searchParams.get('id'), 'Conversation ID'),
      url.searchParams.has('before') ? number(url.searchParams.get('before'), 'message position') : null);
  }
  if (method !== 'POST' || !['rename', 'delete', 'reply'].includes(route)) throw new AppError(404, 'NOT_FOUND', 'This endpoint was not found.');
  limit(route === 'reply' ? 'reply' : 'change');
  const data = await body();
  const id = uuid(data.id, 'Conversation ID');
  if (route === 'rename') return { conversation: await store.rename(userId, id, text(data.title, 'Conversation title', 100)) };
  if (route === 'delete') { await store.delete(userId, id); return { ok: true }; }
  const key = `${userId}:${id}`;
  if (pendingReplies.has(key)) throw new AppError(409, 'GUIDE_BUSY', 'LinguaGuide is already replying in this conversation. Try again in a moment.');
  pendingReplies.add(key);
  try {
    return await saveReply({ data, id, store, userId, profile, ai, capabilities, signal, text });
  } finally {
    pendingReplies.delete(key);
  }
}

async function saveReply({ data, id, store, userId, profile, ai, capabilities, signal, text }) {
  const revision = number(data.revision, 'conversation revision');
  const requestId = uuid(data.requestId, 'Message ID');
  const regenerate = data.regenerate ? uuid(data.regenerate, 'Response ID') : null;
  const page = guideContext(data.page, data.tool);
  if (!regenerate && await store.hasRequest(userId, id, requestId)) return store.get(userId, id);
  const { language } = profile;
  let saved = revision ? await store.get(userId, id, null, regenerate ? null : language) : null;
  if (saved && saved.conversation.revision !== revision) throw staleConversation();
  let message;
  if (regenerate) {
    const [question, reply] = saved?.messages.slice(-2) || [];
    if (question?.role !== 'user' || reply?.role !== 'assistant' || reply.id !== regenerate) throw staleConversation();
    if (question.language !== language || reply.language !== language) {
      throw new AppError(409, 'GUIDE_LANGUAGE_MISMATCH', `Switch to ${question.language} to regenerate this reply.`);
    }
    message = question.content;
    saved = await store.get(userId, id, question.position, language);
    if (saved.conversation.revision !== revision) throw staleConversation();
  } else message = text(data.message, 'Message', 4000);
  const createdAt = new Date().toISOString();
  let answer;
  try {
    answer = await guideReply({ ai, profile, ...page, message, history: saved?.messages || [],
      capabilities, signal, regenerate: Boolean(regenerate), variation: revision });
  } catch (error) {
    if (error.code === 'AI_TIMEOUT') throw new AppError(504, 'AI_TIMEOUT', 'LinguaGuide took too long to reply. You can retry your message.');
    if (error.code === 'AI_RATE_LIMITED') throw new AppError(502, error.code, 'Gemini is busy right now. Try this message again in a moment.');
    if (['AI_PROVIDER_ERROR', 'AI_UNREACHABLE', 'INVALID_AI_OUTPUT'].includes(error.code)) {
      throw new AppError(502, error.code, 'LinguaGuide couldn’t complete a reply just now. You can retry your message.');
    }
    throw error;
  }
  signal.throwIfAborted();
  return store.save(userId, { id, requestId, revision, regenerate, language, message, answer: answer.content,
    metadata: guideMetadata(answer), createdAt });
}
