import type { ReviewReason } from '@liasse/contract/domain';
import type { DocumentSummary } from '@liasse/sdk';
import { LockIcon } from 'lucide-react';
import { statusLabel } from '../lib/format.ts';
import { Badge } from './ui/badge.tsx';

type Status = DocumentSummary['status'];

// Typed by the status enumeration of the contract: a new status fails the build here.
const VARIANTS: Readonly<Record<Status, 'default' | 'secondary' | 'destructive' | 'outline'>> = {
  received: 'outline',
  extracted: 'outline',
  classified: 'outline',
  indexed: 'secondary',
  needs_review: 'default',
  failed: 'destructive',
};

export const StatusBadge = ({ status }: { readonly status: Status }) => (
  <Badge variant={VARIANTS[status]}>{statusLabel(status)}</Badge>
);

export const PrivateBadge = () => (
  <Badge variant="outline">
    <LockIcon />
    private
  </Badge>
);

// Typed by the review reasons of the contract: a new reason fails the build here.
const REASON_LABELS: Readonly<Record<ReviewReason, string>> = {
  low_confidence: 'low confidence',
  type_pending_extraction: 'values owed for a new type',
  type_fallback: 'closest type',
  type_untyped: 'no type',
  reextraction_failed: 're-extraction failed',
  flagged_at_settlement: 'older threshold',
  rejected_values: 'values left out',
};

/** Why a document is flagged, one short badge per reason. */
export const ReviewReasonBadges = ({ reasons }: { readonly reasons: readonly ReviewReason[] }) => (
  <span className="flex flex-wrap gap-1">
    {reasons.map((reason) => (
      <Badge key={reason} variant="outline">
        {REASON_LABELS[reason]}
      </Badge>
    ))}
  </span>
);
