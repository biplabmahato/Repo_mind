export interface ChartDatum {
  label: string;
  value: number;
}

export interface ChartSpec {
  id: string;
  chartType: 'bar' | 'line' | 'donut';
  title: string;
  subtitle?: string;
  xLabel?: string;
  yLabel?: string;
  valuePrefix?: string;
  valueSuffix?: string;
  data: ChartDatum[];
}

export interface TableSpec {
  id: string;
  title: string;
  columns: string[];
  rows: (string | number | null)[][];
}

export interface QueryTrace {
  tool: string;
  args: Record<string, unknown>;
  summary: string;
}

export interface CodeCitation {
  id: string;
  filePath: string;
  startLine: number;
  endLine: number;
  symbol?: string;
  reason: string;
}

export interface RepoFileInput {
  path: string;
  content: string;
}

export interface CommitFileChange {
  path: string;
  additions: number;
  deletions: number;
}

export interface CommitRecord {
  sha: string;
  message: string;
  author: string;
  date: string;
  filesChanged: CommitFileChange[];
}

export interface RepoFile {
  path: string;
  content: string;
  language: string;
  lines: number;
  codeLines: number;
  cyclomaticComplexity: number;
  functionCount: number;
  exports: string[];
  imports: string[];
  externalDeps: string[];
  importedBy: string[];
  commitCount: number;
  churnLines: number;
  hotspotScore: number;
}

export interface HotspotSummary {
  path: string;
  language: string;
  lines: number;
  cyclomaticComplexity: number;
  fanIn: number;
  fanOut: number;
  commitCount: number;
  churnLines: number;
  hotspotScore: number;
}

export interface LanguageStat {
  language: string;
  files: number;
  lines: number;
}

export interface RepoAnalysis {
  name: string;
  sourceType: 'github' | 'zip' | 'sample';
  sourceUrl?: string;
  defaultBranch?: string;
  hasCommitHistory: boolean;
  totalFiles: number;
  totalLines: number;
  totalCodeLines: number;
  avgComplexity: number;
  circularDependencies: string[][];
  languageBreakdown: LanguageStat[];
  files: RepoFile[];
  commits: CommitRecord[];
  topHotspots: HotspotSummary[];
}

export interface RepoChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  citations?: CodeCitation[];
  charts?: ChartSpec[];
  tables?: TableSpec[];
  traces?: QueryTrace[];
  followUps?: string[];
  error?: string;
}

export interface SavedArchitectureInsight {
  id: string;
  repoName: string;
  question: string;
  message: RepoChatMessage;
  savedAt: string;
}
