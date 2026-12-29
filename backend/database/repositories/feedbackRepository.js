import { getDb, isValidUuid } from '../connection.js';
import { mapFeedbackRow } from './mappers.js';

export const createFeedback = async ({
    userId,
    conversationId,
    messageId,
    rating,
    feedbackText = '',
    helpful,
    categories = [],
    usedForTraining = false
}) => {
    const [row] = await getDb()('feedback')
        .insert({
            user_id: userId,
            conversation_id: conversationId,
            message_id: String(messageId),
            rating: Number(rating),
            feedback_text: feedbackText ? String(feedbackText).slice(0, 1000) : null,
            helpful: Boolean(helpful),
            categories: Array.isArray(categories) ? categories : [],
            used_for_training: Boolean(usedForTraining)
        })
        .returning('*');
    return mapFeedbackRow(row);
};

export const listByUser = async (userId) => {
    if (!isValidUuid(userId)) return [];
    const rows = await getDb()('feedback').where({ user_id: userId }).orderBy('created_at', 'desc');
    return rows.map(mapFeedbackRow);
};

export const getFeedbackAggregateStats = async (dateFilter = null) => {
    const q = getDb()('feedback');
    if (dateFilter?.start) q.where('created_at', '>=', dateFilter.start);
    if (dateFilter?.end) q.andWhere('created_at', '<=', dateFilter.end);
    const [row] = await q
        .select(
            getDb().raw('COUNT(*)::int AS total'),
            getDb().raw('COALESCE(SUM(CASE WHEN helpful THEN 1 ELSE 0 END), 0)::int AS helpful_count'),
            getDb().raw('COALESCE(AVG(rating), 0)::numeric(4,2) AS avg_rating')
        );
    return {
        total: Number(row?.total || 0),
        helpfulCount: Number(row?.helpful_count || 0),
        avgRating: Number(row?.avg_rating || 0)
    };
};
