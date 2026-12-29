import { getDb, isValidUuid } from '../connection.js';
import { mapConversationRow } from './mappers.js';

export const createOrAppendMessages = async ({
    userId,
    conversationId = null,
    title = 'Health Consultation',
    metadataPatch = {},
    messages = []
}) => {
    if (!isValidUuid(userId)) throw new Error('Valid userId UUID is required');
    const now = new Date();
    return getDb().transaction(async (trx) => {
        let conv = null;
        if (conversationId && isValidUuid(conversationId)) {
            conv = await trx('conversations')
                .where({ id: conversationId, user_id: userId })
                .whereNull('deleted_at')
                .first();
        }

        if (!conv) {
            [conv] = await trx('conversations')
                .insert({
                    user_id: userId,
                    title: String(title || 'Health Consultation').slice(0, 120),
                    status: 'active',
                    metadata: JSON.stringify(metadataPatch || {}),
                    created_at: now,
                    updated_at: now
                })
                .returning('*');
        } else {
            const mergedMeta = { ...(conv.metadata || {}), ...(metadataPatch || {}) };
            [conv] = await trx('conversations')
                .where({ id: conv.id })
                .update({
                    metadata: JSON.stringify(mergedMeta),
                    updated_at: now
                })
                .returning('*');
        }

        if (Array.isArray(messages) && messages.length > 0) {
            await trx('messages').insert(
                messages.map((m) => ({
                    conversation_id: conv.id,
                    role: m.role,
                    content: m.content,
                    metadata: JSON.stringify(m.metadata || {}),
                    created_at: m.timestamp ? new Date(m.timestamp) : now
                }))
            );
        }

        const msgRows = await trx('messages')
            .where({ conversation_id: conv.id })
            .orderBy('created_at', 'asc');
        return mapConversationRow(conv, msgRows);
    });
};

export const listByUser = async (userId, { status = null, page = 1, limit = 15 } = {}) => {
    if (!isValidUuid(userId)) return { conversations: [], total: 0 };
    const db = getDb();
    const base = db('conversations').where({ user_id: userId }).whereNull('deleted_at');
    if (status && ['active', 'archived'].includes(status)) base.andWhere({ status });

    const [{ cnt }] = await base.clone().count('* as cnt');
    const total = Number(cnt || 0);
    const convRows = await base
        .clone()
        .orderBy('updated_at', 'desc')
        .limit(limit)
        .offset((page - 1) * limit);

    if (!convRows.length) return { conversations: [], total };
    const convIds = convRows.map((c) => c.id);
    const msgRows = await db('messages')
        .whereIn('conversation_id', convIds)
        .orderBy('created_at', 'asc');
    const msgMap = new Map();
    for (const m of msgRows) {
        if (!msgMap.has(m.conversation_id)) msgMap.set(m.conversation_id, []);
        msgMap.get(m.conversation_id).push(m);
    }

    return {
        conversations: convRows.map((c) => mapConversationRow(c, msgMap.get(c.id) || [])),
        total
    };
};

export const findOwnedById = async (conversationId, userId) => {
    if (!isValidUuid(conversationId) || !isValidUuid(userId)) return null;
    const db = getDb();
    const conv = await db('conversations')
        .where({ id: conversationId, user_id: userId })
        .whereNull('deleted_at')
        .first();
    if (!conv) return null;
    const msgRows = await db('messages').where({ conversation_id: conv.id }).orderBy('created_at', 'asc');
    return mapConversationRow(conv, msgRows);
};

export const listPreVisitSummariesForUser = async (userId, limit = 3) => {
    if (!isValidUuid(userId)) return [];
    const { conversations } = await listByUser(userId, { page: 1, limit });
    return conversations;
};

export const updateOwnedById = async (conversationId, userId, { title = undefined, status = undefined }) => {
    if (!isValidUuid(conversationId) || !isValidUuid(userId)) return null;
    const upd = { updated_at: new Date() };
    if (title !== undefined) upd.title = String(title).trim().slice(0, 120);
    if (status !== undefined) upd.status = status;

    const [conv] = await getDb()('conversations')
        .where({ id: conversationId, user_id: userId })
        .whereNull('deleted_at')
        .update(upd)
        .returning('*');
    if (!conv) return null;
    const msgRows = await getDb()('messages').where({ conversation_id: conv.id }).orderBy('created_at', 'asc');
    return mapConversationRow(conv, msgRows);
};

export const softDeleteOwnedById = async (conversationId, userId) => {
    if (!isValidUuid(conversationId) || !isValidUuid(userId)) return null;
    const [conv] = await getDb()('conversations')
        .where({ id: conversationId, user_id: userId })
        .whereNull('deleted_at')
        .update({ deleted_at: new Date(), updated_at: new Date() })
        .returning('*');
    return conv ? mapConversationRow(conv, []) : null;
};

export const archiveActiveForUser = async (userId) => {
    if (!isValidUuid(userId)) return;
    await getDb()('conversations')
        .where({ user_id: userId, status: 'active' })
        .update({ status: 'archived', updated_at: new Date() });
};

export const countConversations = async ({ userId = null, start = null, end = null } = {}) => {
    const q = getDb()('conversations').whereNull('deleted_at');
    if (userId && isValidUuid(userId)) q.andWhere({ user_id: userId });
    if (start) q.andWhere('created_at', '>=', start);
    if (end) q.andWhere('created_at', '<=', end);
    const [{ cnt }] = await q.count('* as cnt');
    return Number(cnt || 0);
};

export const deleteAllForUser = async (userId) => {
    if (!isValidUuid(userId)) return;
    await getDb()('conversations').where({ user_id: userId }).del();
};
