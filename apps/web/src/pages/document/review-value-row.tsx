import type { ReviewedValue } from '@liasse/sdk';
import { Input } from '../../components/ui/input.tsx';
import { Label } from '../../components/ui/label.tsx';
import { Textarea } from '../../components/ui/textarea.tsx';
import { shownValue } from '../../lib/format.ts';
import { confidenceLabel, editTextOf, type ValueDecision } from './review.ts';
import { fieldLabel } from './review-labels.ts';
import { ChoiceGroup } from './review-choice.tsx';

// Everything below that is read from the document is rendered as React text, never as
// markup.

const VALUE_CHOICES = [
  { value: 'accept', label: 'Accept' },
  { value: 'reject', label: 'Reject' },
  { value: 'edit', label: 'Edit' },
] as const;

const EditInput = ({
  id,
  current,
  text,
  onChange,
}: {
  readonly id: string;
  readonly current: unknown;
  readonly text: string;
  readonly onChange: (text: string) => void;
}) =>
  typeof current === 'string' ? (
    <Input
      id={id}
      value={text}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    />
  ) : (
    <Textarea
      id={id}
      className="min-h-24 font-mono text-xs"
      value={text}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    />
  );

const PageReference = ({
  page,
  href,
}: {
  readonly page: number | null;
  readonly href: string | null;
}) => {
  if (page === null) return null;
  const text = `page ${String(page)}`;
  return (
    <>
      {', '}
      {href === null ? (
        text
      ) : (
        <a
          className="underline underline-offset-2"
          href={href}
          target="_blank"
          rel="noopener noreferrer"
        >
          {text}
        </a>
      )}
    </>
  );
};

export const ValueRow = ({
  reviewed,
  current,
  decision,
  kind,
  pageHref,
  readAgain,
  onChange,
}: {
  readonly reviewed: ReviewedValue;
  readonly current: unknown;
  readonly decision: ValueDecision;
  /** What the value is: common or of the type, and its kind. */
  readonly kind: string;
  /** The original file at the page of the quote; null when it cannot be opened there. */
  readonly pageHref: string | null;
  /** Why the value is read again rather than decided here; null when it is decided. */
  readonly readAgain: string | null;
  readonly onChange: (decision: ValueDecision) => void;
}) => {
  const inputId = `review-${reviewed.section}-${reviewed.name}`;
  const label = fieldLabel(reviewed.name);
  return (
    <div className="flex flex-col gap-2 border-b pb-4 last:border-b-0">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <p>
            <span className="font-medium">{label}</span>{' '}
            <span className="text-sm text-muted-foreground">({kind})</span>
          </p>
          <p className="break-words">{shownValue(current)}</p>
          <p className="text-sm text-muted-foreground">
            {confidenceLabel(reviewed.confidence)}
            <PageReference page={reviewed.page} href={pageHref} />
          </p>
          {reviewed.quote === null ? null : (
            <blockquote className="border-l-2 pl-3 text-sm text-muted-foreground italic">
              {reviewed.quote}
            </blockquote>
          )}
          {readAgain === null ? null : <p className="text-sm">{readAgain}</p>}
        </div>
        <ChoiceGroup
          label={`Decision for ${label}`}
          choices={VALUE_CHOICES}
          value={decision.kind}
          disabled={readAgain !== null}
          onChange={(kind) => {
            onChange(kind === 'edit' ? { kind, text: editTextOf(current) } : { kind });
          }}
        />
      </div>
      {decision.kind === 'edit' && readAgain === null ? (
        <div className="grid gap-2">
          <Label htmlFor={inputId}>New value of {label}</Label>
          <EditInput
            id={inputId}
            current={current}
            text={decision.text}
            onChange={(text) => {
              onChange({ kind: 'edit', text });
            }}
          />
        </div>
      ) : null}
    </div>
  );
};
