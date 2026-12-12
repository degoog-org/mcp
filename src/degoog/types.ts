export enum DegoogRoute {
  Search = "/api/search",
  SearchStream = "/api/search/stream",
  SearchRetry = "/api/search/retry",
  Suggest = "/api/suggest",
  SuggestOpenSearch = "/api/suggest/opensearch",
  SearchTabs = "/api/search-tabs",
  TabSearch = "/api/tab-search",
  Extensions = "/api/extensions",
  Commands = "/api/commands",
  Command = "/api/command",
  Docs = "/api/docs",
  Version = "/api/version",
  Health = "/healthz",
  ProxyImage = "/api/proxy/image",
}

export interface DegoogResult {
  title: string;
  url: string;
  snippet: string;
  content?: string;
  source: string;
  score?: number;
  sources?: string[];
  thumbnail?: string;
  imageUrl?: string;
  duration?: string;
}

export interface DegoogTiming {
  name: string;
  id?: string;
  time: number;
  resultCount: number;
  status?: string;
  errorReason?: string;
  httpStatus?: number;
}

export interface DegoogSearchResponse {
  results: DegoogResult[];
  query: string;
  type: string;
  totalTime: number;
  engineTimings: DegoogTiming[];
  relatedSearches: string[];
  totalPages?: number;
  timing?: DegoogTiming;
  partial?: SearchCutShort;
}

export enum SearchCut {
  Settled = "settled",
  Deadline = "deadline",
  Interrupted = "interrupted",
}

export interface SearchCutShort {
  reason: SearchCut;
  stillRunning: string[];
}

export interface DegoogSuggestion {
  text: string;
  source?: string;
}

export interface DegoogTab {
  id: string;
  name: string;
  icon: string | null;
}

export interface DegoogExtension {
  id: string;
  name?: string;
  enabled?: boolean;
  description?: string;
}

export interface DegoogCommand {
  trigger: string;
  aliases?: string[];
  description?: string;
  category?: string;
}

export type SearchFilters = Record<string, string | number | boolean>;

export interface SearchQueryInput {
  query: string;
  type?: string;
  page?: number;
  engines?: string[];
  filters?: SearchFilters;
}

export interface RetryQueryInput extends SearchQueryInput {
  engine: string;
}

export interface StreamEvent {
  event: string;
  data: unknown;
}
