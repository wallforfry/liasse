import type { RejectionReason, RejectionSection } from '@liasse/contract/domain';
import {
  CORE_FIELDS,
  type FieldDefinition,
  KEY_DATES_FIELD,
  ownValue,
} from '@liasse/contract/registry';
import type { DocumentReview, DocumentView, ReviewedValue, TypeView } from '@liasse/sdk';
import { plural } from '../../lib/format.ts';
import {
  confidenceLabel,
  extractedAgain,
  readReview,
  type ReviewDraft,
  reviewedValues,
} from './review.ts';

type Rejection = DocumentReview['rejections'][number];

/** `due_date` as `Due date`: the registry gives a field a name and no label. */
export const fieldLabel = (name: string): string => {
  const words = name.replaceAll('_', ' ').trim();
  return words === '' ? name : `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
};

const definitionLabel = (definition: FieldDefinition): string =>
  definition.type === 'list' ? `list of ${definition.items.type}` : definition.type;

const CORE_DEFINITIONS: Readonly<Record<string, FieldDefinition>> = CORE_FIELDS;

/**
 * What a value is: a value every document has or a field of its type, and its kind as
 * the registry defines it, when the type is known.
 */
export const valueKindLabel = (
  { section, name }: Pick<ReviewedValue, 'section' | 'name'>,
  type: TypeView | undefined,
): string => {
  if (section === 'core') {
    if (name === KEY_DATES_FIELD) return 'common value, list of dates';
    const definition = ownValue(CORE_DEFINITIONS, name);
    return definition === undefined
      ? 'common value'
      : `common value, ${definitionLabel(definition)}`;
  }
  const definition = type === undefined ? undefined : ownValue(type.fields, name);
  return definition === undefined
    ? 'field of the type'
    : `field of the type, ${definitionLabel(definition)}`;
};

/**
 * What weighs the confidence of the document down: the type when the classification is
 * below the threshold, and the common values the server calls doubtful, since the
 * confidence of a document is the lower of its classification and the mean of its common
 * values; the fields of its type do not count. Empty when none does.
 */
export const weakPoints = (review: DocumentReview): readonly string[] => {
  const { type, threshold } = review;
  const typeWeak = !type.manual && type.confidence !== null && type.confidence < threshold;
  return [
    ...(typeWeak ? [`the type (${confidenceLabel(type.confidence)})`] : []),
    ...review.values
      .filter(({ section, doubtful }) => section === 'core' && doubtful)
      .map((value) => `${fieldLabel(value.name)} (${confidenceLabel(value.confidence)})`),
  ];
};

const REJECTION_REASON_TEXT: Readonly<Record<RejectionReason, string>> = {
  malformed: 'the model answered it in a form that could not be read',
  quote_not_found: 'the passage the model quoted is on no page of the text',
  quote_not_stating_value: 'the passage the model quoted does not state this value',
  invalid_value: 'the value is not valid for its kind',
  invalid_key: 'its name cannot be a field name',
  duplicate_of_field: 'it repeats a field of the type',
  over_limit: 'there were more than a document can keep',
  unresolved_entity: 'the name matches no known entity',
  sensitive_identifier: 'it is an identifier that cannot be stored safely',
  identifier_not_in_text: 'the identifier is not written in the text',
};

const UNNAMED_SECTION: Readonly<Record<RejectionSection, string>> = {
  core: 'A common value',
  fields: 'A field',
  extra: 'An extra value',
  facts: 'A fact',
  subjects: 'A subject',
  notice_period: 'The notice period',
};

/** A value the extraction dropped, in a sentence: what it was and why. Never the value. */
export const rejectionSentence = ({ section, name, reason, count }: Rejection): string => {
  const subject = name === null ? UNNAMED_SECTION[section] : fieldLabel(name);
  const times = count === 1 ? '' : ` (${plural(count, 'value')})`;
  return `${subject}${times}: ${REJECTION_REASON_TEXT[reason]}.`;
};

/** The original file opened at a page, for a PDF; null for anything else. */
export const pageHref = (fileHref: string, mime: string, page: number | null): string | null =>
  page === null || mime !== 'application/pdf' ? null : `${fileHref}#page=${String(page)}`;

const counted = (count: number, verb: string): readonly string[] =>
  count === 0 ? [] : [`${verb} ${plural(count, 'value')}`];

const listed = (parts: readonly string[]): string =>
  parts.length <= 1
    ? parts.join('')
    : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1] ?? ''}`;

/**
 * What submitting the review will do, in one sentence, read from the correction it sends:
 * the confirmed values are accepted, a null clears a value and any other value changes it.
 * Null when it asks for the type again, or when the review cannot be sent as it stands.
 */
export const reviewSummary = (
  draft: ReviewDraft,
  document: DocumentView,
  review: DocumentReview,
): string | null => {
  if (draft.reanalysis !== null) return null;
  const reading = readReview(draft, document, review);
  if (!reading.ok) return null;
  const { type, confirm = {}, core = {}, fields = {} } = reading.correction;
  if (type === undefined) return null;
  const set = [...Object.values(core), ...Object.values(fields)];
  const cleared = set.filter((value) => value === null).length;
  const again = reviewedValues(review).filter((value) =>
    extractedAgain(value, draft, document),
  ).length;
  const parts = [
    type === document.type ? `keeps the type ${type}` : `sets the type to ${type}`,
    ...counted(Object.keys(confirm).length, 'accepts'),
    ...counted(cleared, 'clears'),
    ...counted(set.length - cleared, 'changes'),
    ...(again === 0 ? [] : [`leaves ${plural(again, 'value')} to be extracted again`]),
  ];
  return `Submitting ${listed(parts)}.`;
};
