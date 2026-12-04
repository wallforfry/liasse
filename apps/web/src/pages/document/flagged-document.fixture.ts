// A flagged document with the review the server gives it, for the tests of its page.

export const MARKUP = '<img src=x onerror="alert(1)"><b>bold</b>';

export const reviewed = (name: string, section: 'core' | 'fields', doubtful: boolean) => ({
  section,
  name,
  confidence: doubtful ? 0.4 : 0.95,
  page: 2,
  quote: `Quote of ${name} ${MARKUP}`,
  manual: false,
  doubtful,
  confirmable: true,
});

export const FLAGGED_DOCUMENT = {
  id: 'doc_01FLAGGED',
  status: 'needs_review',
  state: 'current',
  type: 'note',
  title: 'Flagged note',
  summary: null,
  mime: 'application/pdf',
  original_name: 'note.pdf',
  source: 'api',
  private: false,
  confidence: 0.4,
  error: null,
  ingested_at: '2026-11-15T10:00:00.000Z',
  updated_at: '2026-11-15T10:00:00.000Z',
  schema_version: 1,
  hint: null,
  analysis_pending: false,
  fields: { note: 'Synthetic note' },
  text: { content: 'Synthetic text', offset: 0, total_length: 14, has_more: false },
  core: { issuer: `Issuer ${MARKUP}`, reference: 'SYN-1', amount: { amount: 12, currency: 'EUR' } },
  review: {
    threshold: 0.7,
    reasons: ['low_confidence'],
    rejected_values: 0,
    rejections: [],
    type: { confidence: 0.9, outcome: 'existing', manual: false, doubtful: false, refusal: null },
    values: [
      reviewed('issuer', 'core', true),
      reviewed('reference', 'core', true),
      reviewed('amount', 'core', true),
      reviewed('note', 'fields', false),
    ],
  },
};
