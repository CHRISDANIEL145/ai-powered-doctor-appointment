import { getDb, isValidUuid } from '../connection.js';
import { mapKnowledgeSourceRow } from './mappers.js';

export const createSource = async ({
    title,
    docType = 'clinical_guideline',
    specialty = 'General physician',
    source,
    sourceUrl = '',
    content,
    keywords = [],
    submittedByAdminId = null
}) => {
    const [row] = await getDb()('knowledge_sources')
        .insert({
            title,
            doc_type: docType,
            specialty,
            source,
            source_url: sourceUrl,
            content,
            keywords: Array.isArray(keywords) ? keywords : [],
            status: 'pending_review',
            version: 1,
            submitted_by_admin_id: isValidUuid(submittedByAdminId) ? submittedByAdminId : null
        })
        .returning('*');
    return mapKnowledgeSourceRow(row);
};

export const listSources = async ({ status = null } = {}) => {
    const q = getDb()('knowledge_sources');
    if (status && ['pending_review', 'approved', 'inactive'].includes(status)) {
        q.where({ status });
    }
    const rows = await q.orderBy('updated_at', 'desc');
    return rows.map(mapKnowledgeSourceRow);
};

export const findById = async (id) => {
    if (!isValidUuid(id)) return null;
    const row = await getDb()('knowledge_sources').where({ id }).first();
    return mapKnowledgeSourceRow(row);
};

export const updateStatusAndMeta = async (id, patch) => {
    if (!isValidUuid(id)) return null;
    const upd = { updated_at: new Date() };
    if (patch.status !== undefined) upd.status = patch.status;
    if (patch.title !== undefined) upd.title = patch.title;
    if (patch.content !== undefined) upd.content = patch.content;
    if (patch.specialty !== undefined) upd.specialty = patch.specialty;
    if (patch.reviewedByAdminId !== undefined) {
        upd.reviewed_by_admin_id = isValidUuid(patch.reviewedByAdminId) ? patch.reviewedByAdminId : null;
    }
    if (patch.reviewedAt !== undefined) upd.reviewed_at = patch.reviewedAt;
    if (patch.lastIndexedAt !== undefined) upd.last_indexed_at = patch.lastIndexedAt;
    if (patch.indexingError !== undefined) upd.indexing_error = patch.indexingError;
    if (patch.incrementVersion) {
        const current = await getDb()('knowledge_sources').select('version').where({ id }).first();
        if (!current) return null;
        upd.version = Number(current.version || 1) + 1;
    }
    const [row] = await getDb()('knowledge_sources').where({ id }).update(upd).returning('*');
    return mapKnowledgeSourceRow(row);
};

export const markApprovedBatchIndexed = async (ids = [], { indexedAt = null, error = null } = {}) => {
    if (!ids.length) return;
    await getDb()('knowledge_sources')
        .whereIn('id', ids)
        .update({
            ...(indexedAt ? { last_indexed_at: indexedAt } : {}),
            indexing_error: error,
            updated_at: new Date()
        });
};
