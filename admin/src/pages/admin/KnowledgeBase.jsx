import React, { useContext, useEffect, useState } from 'react';
import { AdminContext } from '../../context/AdminContext';

const STATUS_STYLES = {
  approved: 'bg-emerald-100 text-emerald-700',
  pending_review: 'bg-amber-100 text-amber-800',
  inactive: 'bg-gray-200 text-gray-700'
};

const KnowledgeBase = () => {
  const {
    aToken,
    getKnowledgeSources,
    createKnowledgeSource,
    updateKnowledgeSourceStatus,
    rebuildKnowledgeIndex
  } = useContext(AdminContext);

  const [sources, setSources] = useState([]);
  const [indexStats, setIndexStats] = useState(null);
  const [loading, setLoading] = useState(false);

  // Add source form
  const [title, setTitle] = useState('');
  const [docType, setDocType] = useState('clinical_guideline');
  const [specialty, setSpecialty] = useState('General physician');
  const [sourceName, setSourceName] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [content, setContent] = useState('');

  const refresh = async () => {
    setLoading(true);
    const data = await getKnowledgeSources();
    setSources(data.sources || []);
    setIndexStats(data.indexStats || null);
    setLoading(false);
  };

  useEffect(() => {
    if (aToken) refresh();
  }, [aToken]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const created = await createKnowledgeSource({
      title,
      docType,
      specialty,
      source: sourceName,
      sourceUrl,
      content
    });
    if (created) {
      setTitle('');
      setSourceName('');
      setSourceUrl('');
      setContent('');
      await refresh();
    }
  };

  const handleStatusChange = async (id, nextStatus) => {
    await updateKnowledgeSourceStatus(id, nextStatus);
    await refresh();
  };

  return (
    <div className='w-full max-w-6xl m-5 space-y-6'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <div>
          <h1 className='text-lg font-medium text-gray-800'>Medical Knowledge-Base Administration</h1>
          <p className='text-xs text-gray-500'>Only admin-approved sources are published into the persistent FAISS index.</p>
        </div>
        <button
          type='button'
          onClick={async () => {
            await rebuildKnowledgeIndex();
            await refresh();
          }}
          className='px-4 py-2 bg-primary text-white text-xs rounded-lg'
        >
          Rebuild FAISS Index
        </button>
      </div>

      {indexStats && (
        <div className='bg-white border rounded-xl p-4 text-xs grid grid-cols-2 sm:grid-cols-4 gap-3'>
          <div>
            <p className='text-gray-500'>Vector Backend</p>
            <p className='font-semibold text-gray-800'>{indexStats.vector_db?.backend || 'faiss-cpu'}</p>
          </div>
          <div>
            <p className='text-gray-500'>Total Vectors Indexed</p>
            <p className='font-semibold text-gray-800'>{indexStats.vector_db?.total ?? 0}</p>
          </div>
          <div>
            <p className='text-gray-500'>Embedding Model</p>
            <p className='font-semibold text-gray-800 truncate'>{indexStats.vector_db?.embedding_model || 'MiniLM'}</p>
          </div>
          <div>
            <p className='text-gray-500'>Graph Ontology Entities</p>
            <p className='font-semibold text-gray-800'>
              {indexStats.graph_db?.diseases || 0} diseases / {indexStats.graph_db?.edges || 0} edges
            </p>
          </div>
        </div>
      )}

      {/* Submit Curated Knowledge Source */}
      <form onSubmit={handleSubmit} className='bg-white border rounded-xl p-5 space-y-3 text-sm'>
        <h2 className='font-semibold text-gray-800'>Add Medical Source for Review</h2>
        <div className='grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs'>
          <input
            type='text'
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder='Source Title'
            className='border rounded px-3 py-2'
          />
          <select value={docType} onChange={(e) => setDocType(e.target.value)} className='border rounded px-3 py-2'>
            <option value='clinical_guideline'>Clinical Guideline</option>
            <option value='symptom'>Symptom</option>
            <option value='disease'>Disease</option>
            <option value='lab_reference'>Lab Reference</option>
            <option value='medical_info'>General Health Info</option>
          </select>
          <select value={specialty} onChange={(e) => setSpecialty(e.target.value)} className='border rounded px-3 py-2'>
            <option value='General physician'>General physician</option>
            <option value='Gynecologist'>Gynecologist</option>
            <option value='Dermatologist'>Dermatologist</option>
            <option value='Pediatricians'>Pediatricians</option>
            <option value='Neurologist'>Neurologist</option>
            <option value='Gastroenterologist'>Gastroenterologist</option>
          </select>
        </div>
        <div className='grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs'>
          <input
            type='text'
            required
            value={sourceName}
            onChange={(e) => setSourceName(e.target.value)}
            placeholder='Attribution Authority (e.g. MedlinePlus NIH / WHO / NHS)'
            className='border rounded px-3 py-2'
          />
          <input
            type='url'
            value={sourceUrl}
            onChange={(e) => setSourceUrl(e.target.value)}
            placeholder='Reference URL (optional)'
            className='border rounded px-3 py-2'
          />
        </div>
        <textarea
          rows={3}
          required
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder='Clinical summary or guideline passage...'
          className='w-full border rounded px-3 py-2 text-xs'
        />
        <button type='submit' className='px-4 py-2 bg-primary text-white text-xs rounded-lg'>
          Submit as Pending Review
        </button>
      </form>

      {/* Sources Registry */}
      <div className='bg-white border rounded-xl divide-y text-xs'>
        {loading && <p className='p-4 text-gray-500'>Loading sources...</p>}
        {sources.map((src) => (
          <div key={src._id} className='p-4 space-y-2'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <div>
                <p className='font-semibold text-sm text-gray-800'>
                  {src.title} <span className='text-gray-400 font-normal'>(v{src.version})</span>
                </p>
                <p className='text-gray-500'>
                  {src.source} · Specialty: {src.specialty} · Type: {src.docType}
                </p>
              </div>
              <span className={`px-2.5 py-0.5 rounded-full font-medium ${STATUS_STYLES[src.status] || STATUS_STYLES.pending_review}`}>
                {src.status}
              </span>
            </div>
            <p className='text-gray-600'>{src.content}</p>
            {src.indexingError && <p className='text-red-600'>Indexing error: {src.indexingError}</p>}
            {src.lastIndexedAt && <p className='text-emerald-700'>Last indexed: {new Date(src.lastIndexedAt).toLocaleString()}</p>}
            <div className='flex gap-3 pt-1'>
              {src.status !== 'approved' && (
                <button onClick={() => handleStatusChange(src._id, 'approved')} className='text-emerald-700 hover:underline'>
                  Approve &amp; Index
                </button>
              )}
              {src.status !== 'inactive' && (
                <button onClick={() => handleStatusChange(src._id, 'inactive')} className='text-red-600 hover:underline'>
                  Deactivate
                </button>
              )}
            </div>
          </div>
        ))}
        {!loading && sources.length === 0 && (
          <p className='p-6 text-gray-500'>No custom admin-submitted sources yet (base curated clinical corpus remains indexed).</p>
        )}
      </div>
    </div>
  );
};

export default KnowledgeBase;
