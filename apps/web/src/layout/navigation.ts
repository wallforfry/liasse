import {
  FileTextIcon,
  GitPullRequestArrowIcon,
  InboxIcon,
  ListChecksIcon,
  KeyRoundIcon,
  LockKeyholeIcon,
  MailIcon,
  type LucideIcon,
  NetworkIcon,
  PlugIcon,
  SettingsIcon,
  ShapesIcon,
  UploadIcon,
} from 'lucide-react';

export interface NavigationItem {
  readonly label: string;
  /** Under the base `/ui` of the router. */
  readonly path: string;
  readonly icon: LucideIcon;
}

export const REVIEW_PATH = '/review';
export const CHANGES_PATH = '/changes';
export const SOURCES_PATH = '/sources';
export const NEW_SOURCE_PATH = '/sources/new';
export const editSourcePath = (id: string): string => `/sources/${encodeURIComponent(id)}/edit`;
export const SETTINGS_PATH = '/account/settings';
export const JOBS_PATH = '/jobs';

export const NAVIGATION: readonly NavigationItem[] = [
  { label: 'Documents', path: '/documents', icon: FileTextIcon },
  { label: 'Review', path: REVIEW_PATH, icon: InboxIcon },
  { label: 'Upload', path: '/upload', icon: UploadIcon },
  { label: 'Sources', path: SOURCES_PATH, icon: MailIcon },
  { label: 'Types', path: '/types', icon: ShapesIcon },
  { label: 'Graph', path: '/graph', icon: NetworkIcon },
  { label: 'Changes', path: CHANGES_PATH, icon: GitPullRequestArrowIcon },
  { label: 'Jobs', path: JOBS_PATH, icon: ListChecksIcon },
];

export const ACCOUNT_NAVIGATION: readonly NavigationItem[] = [
  { label: 'API keys', path: '/account/api-keys', icon: KeyRoundIcon },
  { label: 'MCP connections', path: '/account/mcp-connections', icon: PlugIcon },
  { label: 'Change password', path: '/account/password', icon: LockKeyholeIcon },
  { label: 'Settings', path: SETTINGS_PATH, icon: SettingsIcon },
];

export const documentPath = (id: string): string => `/documents/${encodeURIComponent(id)}`;

/** The file route of the REST API, outside the router: the session cookie opens it. */
export const documentFilePath = (id: string): string => `/documents/${encodeURIComponent(id)}/file`;

export const searchPath = (query: string): string =>
  `/documents?${new URLSearchParams({ q: query }).toString()}`;
