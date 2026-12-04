import type { JobView } from '@liasse/sdk';
import { BanIcon, RotateCwIcon, XIcon } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '../../components/ui/alert-dialog.tsx';
import { Button } from '../../components/ui/button.tsx';
import { useCancelJob, useDismissJob, useRetryJob } from './use-job-actions.ts';

// The kind whose cancellation fails the document it processes.
const PROCESSING = 'process_document';

const CancelJob = ({ job }: { readonly job: JobView }) => {
  const cancel = useCancelJob(job);
  const cancelNow = () => {
    cancel.mutate();
  };
  const button = (
    <Button
      variant="ghost"
      size="sm"
      disabled={cancel.isPending}
      aria-label={`Cancel ${job.kind} ${job.id}`}
      onClick={job.kind === PROCESSING ? undefined : cancelNow}
    >
      <BanIcon />
      Cancel
    </Button>
  );
  if (job.kind !== PROCESSING) return button;
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>{button}</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Cancel this processing?</AlertDialogTitle>
          <AlertDialogDescription>
            The document is marked failed, with the error processing_cancelled. It can be processed
            again later with Retry on its page.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={cancelNow}>
            Cancel processing
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

const RetryJob = ({ job }: { readonly job: JobView }) => {
  const retry = useRetryJob(job);
  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={retry.isPending}
      aria-label={`Retry ${job.kind} ${job.id}`}
      onClick={() => {
        retry.mutate();
      }}
    >
      <RotateCwIcon />
      Retry
    </Button>
  );
};

const DismissJob = ({ job }: { readonly job: JobView }) => {
  const dismiss = useDismissJob(job);
  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={dismiss.isPending}
      aria-label={`Dismiss ${job.kind} ${job.id}`}
      onClick={() => {
        dismiss.mutate();
      }}
    >
      <XIcon />
      Dismiss
    </Button>
  );
};

/** What the server says can be done with a job: it holds the policy, the page shows it. */
export const JobActions = ({ job }: { readonly job: JobView }) => (
  <div className="flex justify-end gap-1">
    {job.cancellable ? <CancelJob job={job} /> : null}
    {job.retryable ? <RetryJob job={job} /> : null}
    {job.status === 'failed' ? <DismissJob job={job} /> : null}
  </div>
);
