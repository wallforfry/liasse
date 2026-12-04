import type { DocumentReview, DocumentView, TypeView } from '@liasse/sdk';
import { describe, expect, it } from 'vitest';
import {
  fieldLabel,
  pageHref,
  rejectionSentence,
  reviewSummary,
  valueKindLabel,
  weakPoints,
} from './review-labels.ts';
import type { ReviewDraft } from './review.ts';

const value = (name: string, section: 'core' | 'fields', confidence: number | null) => ({
  section,
  name,
  confidence,
  page: 1,
  quote: null,
  manual: false,
  doubtful: confidence === null || confidence < 0.7,
  confirmable: true,
});

const REVIEW: DocumentReview = {
  threshold: 0.7,
  reasons: ['low_confidence'],
  rejected_values: 0,
  rejections: [],
  type: { confidence: 0.5, outcome: 'existing', manual: false, doubtful: false, refusal: null },
  values: [
    value('due_date', 'core', 0.4),
    value('amount', 'core', 0.9),
    value('meter', 'fields', null),
  ],
};

const DOCUMENT = { id: 'doc_01SYNTHETIC', type: 'energy_bill' } as const;
const asDocument = (document: Pick<DocumentView, 'id' | 'type'>): DocumentView => ({
  status: 'needs_review',
  state: 'current',
  title: null,
  summary: null,
  mime: 'application/pdf',
  original_name: 'bill.pdf',
  source: 'api',
  private: false,
  confidence: 0.4,
  error: null,
  ingested_at: '2026-11-15T10:00:00.000Z',
  updated_at: '2026-11-15T10:00:00.000Z',
  schema_version: 1,
  hint: null,
  analysis_pending: false,
  core: {},
  ...document,
});

const TYPE: TypeView = {
  slug: 'energy_bill',
  description: 'A bill for gas or electricity.',
  parent_slug: null,
  version: 1,
  status: 'stable',
  aliases: [],
  fields: { meter: { type: 'identifier' }, readings: { type: 'list', items: { type: 'number' } } },
  document_count: 1,
};

describe('the labels of a review', () => {
  it('reads a field name as words', () => {
    expect(fieldLabel('due_date')).toBe('Due date');
    expect(fieldLabel('amount')).toBe('Amount');
  });

  it('says what a value is, from the core or the type it belongs to', () => {
    expect(valueKindLabel({ section: 'core', name: 'due_date' }, undefined)).toBe(
      'common value, date',
    );
    expect(valueKindLabel({ section: 'core', name: 'key_dates' }, undefined)).toBe(
      'common value, list of dates',
    );
    expect(valueKindLabel({ section: 'fields', name: 'readings' }, TYPE)).toBe(
      'field of the type, list of number',
    );
    expect(valueKindLabel({ section: 'fields', name: 'constructor' }, TYPE)).toBe(
      'field of the type',
    );
  });

  it('names the type and the doubtful common values as what lowers the confidence', () => {
    expect(weakPoints(REVIEW)).toEqual(['the type (confidence 50%)', 'Due date (confidence 40%)']);
    expect(
      weakPoints({
        ...REVIEW,
        values: [value('issuer', 'core', null), value('meter', 'fields', 0.2)],
      }),
    ).toEqual(['the type (confidence 50%)', 'Issuer (confidence unknown)']);
    expect(
      weakPoints({ ...REVIEW, type: { ...REVIEW.type, confidence: 0.9 }, values: [] }),
    ).toEqual([]);
  });

  it('tells why a value was left out, without the value', () => {
    expect(
      rejectionSentence({ section: 'core', name: 'due_date', reason: 'quote_not_found', count: 1 }),
    ).toBe('Due date: the passage the model quoted is on no page of the text.');
    expect(
      rejectionSentence({ section: 'facts', name: null, reason: 'over_limit', count: 3 }),
    ).toBe('A fact (3 values): there were more than a document can keep.');
  });

  it('opens a PDF at the page of a quote, and nothing else', () => {
    expect(pageHref('/documents/x/file', 'application/pdf', 3)).toBe('/documents/x/file#page=3');
    expect(pageHref('/documents/x/file', 'image/png', 3)).toBeNull();
    expect(pageHref('/documents/x/file', 'application/pdf', null)).toBeNull();
  });

  it('sums up what submitting the review sends', () => {
    const document = asDocument(DOCUMENT);
    const draft = {
      type: 'energy_bill',
      reanalysis: null,
      decisions: { 'core.due_date': { kind: 'reject' } },
    } as const;
    expect(reviewSummary(draft, document, REVIEW)).toBe(
      'Submitting keeps the type energy_bill, accepts 1 value and clears 1 value.',
    );
    expect(reviewSummary({ ...draft, type: 'water_bill' }, document, REVIEW)).toBe(
      'Submitting sets the type to water_bill, clears 1 value and leaves 1 value to be extracted again.',
    );
    expect(reviewSummary({ ...draft, reanalysis: '' }, document, REVIEW)).toBeNull();
  });

  it('sums up the correction the review sends, and nothing while it cannot be sent', () => {
    const document = asDocument(DOCUMENT);
    const edited = (text: string): ReviewDraft => ({
      type: 'energy_bill',
      reanalysis: null,
      decisions: { 'core.due_date': { kind: 'edit', text } },
    });
    expect(reviewSummary(edited('"2026-12-01"'), document, REVIEW)).toBe(
      'Submitting keeps the type energy_bill, accepts 1 value and changes 1 value.',
    );
    expect(reviewSummary(edited('null'), document, REVIEW)).toBe(
      'Submitting keeps the type energy_bill, accepts 1 value and clears 1 value.',
    );
    expect(reviewSummary(edited('not JSON'), document, REVIEW)).toBeNull();
    expect(reviewSummary({ ...edited('"2026-12-01"'), type: ' ' }, document, REVIEW)).toBeNull();
  });
});
