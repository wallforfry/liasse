import type { JobView } from '@liasse/sdk';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { useClient } from '../../api/session.ts';
import { DataTable } from '../../components/data-table/data-table.tsx';
import { dataTableColumns } from '../../components/data-table/data-table-columns.ts';
import { ErrorAlert } from '../../components/error-alert.tsx';
import { PageHeader } from '../../components/page-header.tsx';
import { Badge } from '../../components/ui/badge.tsx';
import { Skeleton } from '../../components/ui/skeleton.tsx';
import { Tabs, TabsList, TabsTrigger } from '../../components/ui/tabs.tsx';
import { documentPath } from '../../layout/navigation.ts';
import { formatTime } from '../../lib/format.ts';
import { JobActions } from './job-actions.tsx';
import {
  isJobFilter,
  JOB_FILTERS,
  type JobFilter,
  JOBS_QUERY_KEY,
  pollJobs,
} from './jobs-query.ts';

const STATUS_VARIANT = {
  queued: 'secondary',
  running: 'default',
  failed: 'destructive',
} as const satisfies Readonly<Record<JobView['status'], 'secondary' | 'default' | 'destructive'>>;

const column = dataTableColumns<JobView>();

const columns = column.columns([
  column.accessor('kind', {
    header: 'Kind',
    meta: { className: 'font-mono text-xs' },
  }),
  column.accessor('status', {
    header: 'Status',
    cell: ({ getValue }) => <Badge variant={STATUS_VARIANT[getValue()]}>{getValue()}</Badge>,
  }),
  column.display({
    id: 'attempts',
    header: 'Attempts',
    cell: ({ row }) => `${String(row.original.attempts)}/${String(row.original.max_attempts)}`,
  }),
  column.accessor('created_at', {
    header: 'Created',
    cell: ({ getValue }) => formatTime(getValue()),
  }),
  column.accessor('run_after', {
    header: 'Run after',
    cell: ({ getValue }) => formatTime(getValue()),
  }),
  column.accessor('document_id', {
    header: 'Document',
    cell: ({ getValue }) => {
      const documentId = getValue();
      return documentId === null ? null : (
        <Link
          to={documentPath(documentId)}
          className="font-mono text-xs underline-offset-4 hover:underline"
        >
          {documentId}
        </Link>
      );
    },
  }),
  // A last error may quote a provider: it is rendered as text only, cut to two lines,
  // the whole of it on hover.
  column.accessor('last_error', {
    header: 'Last error',
    meta: { className: 'max-w-80 whitespace-normal' },
    cell: ({ getValue }) => {
      const lastError = getValue();
      return lastError === null ? null : (
        <span title={lastError} className="line-clamp-2 text-xs break-words">
          {lastError}
        </span>
      );
    },
  }),
  column.display({
    id: 'actions',
    header: () => <span className="sr-only">Actions</span>,
    meta: { className: 'text-right' },
    cell: ({ row }) => <JobActions job={row.original} />,
  }),
]);

const FILTER_LABEL: Readonly<Record<JobFilter, string>> = {
  all: 'All',
  queued: 'Queued',
  running: 'Running',
  failed: 'Failed',
};

/** The job queue: what waits, what runs and what failed, with what can be done of each. */
export const JobsPage = () => {
  const client = useClient();
  const [filter, setFilter] = useState<JobFilter>('all');
  const jobs = useQuery({
    queryKey: [...JOBS_QUERY_KEY, filter],
    queryFn: async () => client.listJobs(filter === 'all' ? {} : { status: filter }),
    refetchInterval: (query) => pollJobs(query.state.data?.jobs),
  });

  const body = (() => {
    if (jobs.isPending) return <Skeleton className="h-24 w-full" />;
    if (jobs.isError) return <ErrorAlert error={jobs.error} title="The jobs could not be listed" />;
    if (jobs.data.jobs.length === 0) {
      return (
        <p className="text-sm text-muted-foreground">
          {filter === 'all' ? 'No job is queued, running or failed.' : `No job is ${filter}.`}
        </p>
      );
    }
    return (
      <>
        <DataTable columns={columns} data={jobs.data.jobs} getRowId={({ id }) => id} />
        {jobs.data.truncated ? (
          <p className="text-sm text-muted-foreground">
            Only the {String(jobs.data.jobs.length)} newest jobs are listed.
          </p>
        ) : null}
      </>
    );
  })();

  return (
    <>
      <PageHeader
        title="Jobs"
        description="The background work queued, running or failed, the newest first. Succeeded jobs are not listed."
      />
      <Tabs
        value={filter}
        onValueChange={(value) => {
          if (isJobFilter(value)) setFilter(value);
        }}
      >
        <TabsList>
          {JOB_FILTERS.map((value) => (
            <TabsTrigger key={value} value={value}>
              {FILTER_LABEL[value]}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {body}
    </>
  );
};
