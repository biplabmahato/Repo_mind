import { useEffect, useMemo, useRef, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { CodeExplorerPane } from './components/CodeExplorerPane.tsx';
import { DependencyGraphView } from './components/DependencyGraphView.tsx';
import { RepoChatPanel } from './components/RepoChatPanel.tsx';
import { RepoImportView } from './components/RepoImportView.tsx';
import { RepoLandingView } from './components/RepoLandingView.tsx';
import { SavedRepoInsightsView } from './components/SavedRepoInsightsView.tsx';
import {
  generateRepoStarterQuestions,
  SAMPLE_REPOS,
  type SampleRepoDef,
} from './data/sampleRepos.ts';
import { analyzeRepository } from './shared/repoAnalyzer.ts';
import type {
  ChartSpec,
  CodeCitation,
  CommitRecord,
  QueryTrace,
  RepoAnalysis,
  RepoChatMessage,
  RepoFileInput,
  SavedArchitectureInsight,
  TableSpec,
} from './shared/repoTypes.ts';
import { extractRepoFromZipBuffer } from './utils/zipParser.ts';

type ActiveTab = 'landing' | 'workspace' | 'dependencies' | 'insights' | 'repos';
type WorkspaceMode = 'split' | 'code' | 'chat';

const SAVED_INSIGHTS_KEY = 'codeatlas_saved_insights_v1';
const THEME_STORAGE_KEY = 'codeatlas_theme_v1';

interface ActiveRepoState {
  repoId: string | null;
  analysis: RepoAnalysis;
  rawFiles: RepoFileInput[];
  commits: CommitRecord[];
}

function buildInitialRepoState(): ActiveRepoState {
  const sample = SAMPLE_REPOS[0];
  const analysis = analyzeRepository({
    name: sample.name,
    sourceType: 'sample',
    rawFiles: sample.rawFiles,
    commits: sample.commits,
  });
  return {
    repoId: null,
    analysis,
    rawFiles: sample.rawFiles,
    commits: sample.commits,
  };
}

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem(THEME_STORAGE_KEY) === 'dark';
    } catch {
      return false;
    }
  });

  const [activeTab, setActiveTab] = useState<ActiveTab>('landing');
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>('split');
  const [repoState, setRepoState] = useState<ActiveRepoState>(() => buildInitialRepoState());
  const [selectedFilePath, setSelectedFilePath] = useState<string>(
    () => repoState.analysis.files[0]?.path ?? ''
  );
  const [highlightRange, setHighlightRange] = useState<{
    startLine: number;
    endLine: number;
  } | null>(null);

  const [isLoadingRepo, setIsLoadingRepo] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const [messages, setMessages] = useState<RepoChatMessage[]>([]);
  const [isChatLoading, setIsChatLoading] = useState(false);

  const [savedInsights, setSavedInsights] = useState<SavedArchitectureInsight[]>(() => {
    try {
      const raw = localStorage.getItem(SAVED_INSIGHTS_KEY);
      return raw ? (JSON.parse(raw) as SavedArchitectureInsight[]) : [];
    } catch {
      return [];
    }
  });

  const headerZipInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      localStorage.setItem(THEME_STORAGE_KEY, darkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage failures
    }
  }, [darkMode]);

  useEffect(() => {
    try {
      localStorage.setItem(SAVED_INSIGHTS_KEY, JSON.stringify(savedInsights));
    } catch {
      // Ignore storage quota issues
    }
  }, [savedInsights]);

  const applyNewAnalysis = (
    repoId: string | null,
    analysis: RepoAnalysis,
    rawFiles: RepoFileInput[],
    commits: CommitRecord[]
  ) => {
    setRepoState({ repoId, analysis, rawFiles, commits });
    setSelectedFilePath(analysis.topHotspots[0]?.path ?? analysis.files[0]?.path ?? '');
    setHighlightRange(null);
    setMessages([]);
    setWorkspaceMode('split');
    setActiveTab('workspace');
  };

  const registerRepoOnServer = async (params: {
    name: string;
    sourceType: 'github' | 'zip' | 'sample';
    rawFiles: RepoFileInput[];
    commits: CommitRecord[];
  }) => {
    setIsLoadingRepo(true);
    setImportError(null);
    try {
      const localAnalysis = analyzeRepository({
        name: params.name,
        sourceType: params.sourceType,
        rawFiles: params.rawFiles,
        commits: params.commits,
      });

      let serverRepoId: string | null = null;
      let serverAnalysis: RepoAnalysis = localAnalysis;

      const resp = await fetch('/api/repos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: params.name,
          sourceType: params.sourceType,
          rawFiles: params.rawFiles,
          commits: params.commits,
        }),
      });

      if (resp.ok) {
        const data = (await resp.json()) as { repoId: string; analysis: RepoAnalysis };
        serverRepoId = data.repoId;
        serverAnalysis = data.analysis;
      }

      applyNewAnalysis(serverRepoId, serverAnalysis, params.rawFiles, params.commits);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to analyze repository.');
    } finally {
      setIsLoadingRepo(false);
    }
  };

  const handleImportGitHub = async (url: string) => {
    setIsLoadingRepo(true);
    setImportError(null);
    try {
      const resp = await fetch('/api/repos/github', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });

      const data = (await resp.json()) as {
        repoId?: string;
        analysis?: RepoAnalysis;
        error?: string;
      };

      if (!resp.ok || !data.analysis) {
        setImportError(data.error || `GitHub import failed (${resp.status}).`);
        return;
      }

      const rawFiles = data.analysis.files.map((f) => ({ path: f.path, content: f.content }));
      applyNewAnalysis(data.repoId ?? null, data.analysis, rawFiles, data.analysis.commits);
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Network error fetching GitHub repository.'
      );
    } finally {
      setIsLoadingRepo(false);
    }
  };

  const handleUploadZip = async (file: File) => {
    setIsLoadingRepo(true);
    setImportError(null);
    try {
      const buffer = await file.arrayBuffer();
      const extracted = await extractRepoFromZipBuffer(buffer, file.name);
      await registerRepoOnServer({
        name: extracted.name,
        sourceType: 'zip',
        rawFiles: extracted.rawFiles,
        commits: [],
      });
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Could not extract .zip archive.');
      setIsLoadingRepo(false);
    }
  };

  const handleSelectSample = async (sample: SampleRepoDef) => {
    await registerRepoOnServer({
      name: sample.name,
      sourceType: 'sample',
      rawFiles: sample.rawFiles,
      commits: sample.commits,
    });
  };

  const handleSendMessage = async (text: string) => {
    if (isChatLoading) return;

    const userMsg: RepoChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: text,
      timestamp: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, userMsg]);
    setIsChatLoading(true);

    try {
      const resp = await fetch('/api/repo-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repoId: repoState.repoId ?? undefined,
          question: text,
          history: messages.map((m) => ({ role: m.role, content: m.content })),
          repoFallback: {
            name: repoState.analysis.name,
            sourceType: repoState.analysis.sourceType,
            sourceUrl: repoState.analysis.sourceUrl,
            defaultBranch: repoState.analysis.defaultBranch,
            rawFiles: repoState.rawFiles,
            commits: repoState.commits,
          },
        }),
      });

      const data = (await resp.json()) as {
        repoId?: string;
        answer?: string;
        citations?: CodeCitation[];
        charts?: ChartSpec[];
        tables?: TableSpec[];
        traces?: QueryTrace[];
        followUps?: string[];
        error?: string;
      };

      if (!resp.ok) {
        setMessages((prev) => [
          ...prev,
          {
            id: crypto.randomUUID(),
            role: 'assistant',
            content: '',
            timestamp: new Date().toISOString(),
            error: data.error || `Request failed with status ${resp.status}.`,
          },
        ]);
        return;
      }

      if (data.repoId && data.repoId !== repoState.repoId) {
        setRepoState((prev) => ({ ...prev, repoId: data.repoId! }));
      }

      setMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: 'assistant',
          content: data.answer || 'Analysis complete.',
          timestamp: new Date().toISOString(),
          citations: data.citations,
          charts: data.charts,
          tables: data.tables,
          traces: data.traces,
          followUps: data.followUps,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: 'assistant',
          content: '',
          timestamp: new Date().toISOString(),
          error:
            err instanceof Error
              ? err.message
              : 'Network error communicating with the repository analysis server.',
        },
      ]);
    } finally {
      setIsChatLoading(false);
    }
  };

  const handleJumpToCitation = (cit: CodeCitation) => {
    setSelectedFilePath(cit.filePath);
    setHighlightRange({ startLine: cit.startLine, endLine: cit.endLine });
    setActiveTab('workspace');
    if (workspaceMode === 'chat') setWorkspaceMode('split');
  };

  const handleSaveInsight = (question: string, message: RepoChatMessage) => {
    setSavedInsights((prev) => {
      if (prev.some((i) => i.id === message.id)) return prev;
      return [
        {
          id: message.id,
          repoName: repoState.analysis.name,
          question,
          message,
          savedAt: new Date().toISOString(),
        },
        ...prev,
      ];
    });
  };

  const savedIds = useMemo(() => new Set(savedInsights.map((i) => i.id)), [savedInsights]);

  const starterQuestions = useMemo(
    () => generateRepoStarterQuestions(repoState.analysis),
    [repoState.analysis]
  );

  const navItems: { id: ActiveTab; label: string }[] = [
    { id: 'landing', label: 'Overview' },
    { id: 'workspace', label: 'Workspace' },
    { id: 'dependencies', label: 'Dependencies & Hotspots' },
    { id: 'insights', label: 'Saved Insights' },
    { id: 'repos', label: 'Repositories' },
  ];

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <input
        ref={headerZipInputRef}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleUploadZip(file);
          e.target.value = '';
        }}
      />

      {/* Strict 3-Zone Top Bar */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-8 border-b border-slate-200 bg-white px-6 dark:border-slate-800 dark:bg-slate-900">
        <button
          type="button"
          onClick={() => setActiveTab('landing')}
          className="font-display shrink-0 whitespace-nowrap text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100"
        >
          CodeAtlas
        </button>

        <nav className="flex items-center gap-6 overflow-x-auto text-sm font-medium">
          {navItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative shrink-0 whitespace-nowrap py-4 transition-colors ${
                  isActive
                    ? 'text-slate-900 dark:text-slate-100'
                    : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                {item.label}
                {isActive && (
                  <span className="absolute right-0 bottom-0 left-0 h-0.5 bg-blue-600 dark:bg-blue-500" />
                )}
              </button>
            );
          })}
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            disabled={isLoadingRepo}
            onClick={() => headerZipInputRef.current?.click()}
            className="shrink-0 whitespace-nowrap rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-700"
          >
            Upload .zip
          </button>
        </div>
      </header>

      {/* Contextual Workspace Sub-Toolbar */}
      {(activeTab === 'workspace' || activeTab === 'dependencies') && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-4 border-b border-slate-200 bg-white px-6 py-2.5 dark:border-slate-800 dark:bg-slate-900/90">
          <div className="flex min-w-0 items-center gap-3 text-xs">
            <span className="truncate font-mono font-semibold text-slate-900 dark:text-slate-100">
              {repoState.analysis.name}
            </span>
            <span className="hidden text-slate-400 sm:inline" aria-hidden="true">
              ·
            </span>
            <span className="hidden whitespace-nowrap font-mono tabular-nums text-slate-500 sm:inline dark:text-slate-400">
              {repoState.analysis.totalFiles} files · {repoState.analysis.totalLines.toLocaleString()} lines · avg CC{' '}
              {repoState.analysis.avgComplexity}
              {repoState.analysis.hasCommitHistory
                ? ` · ${repoState.analysis.commits.length} commits`
                : ''}
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            {activeTab === 'workspace' && (
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
                {(
                  [
                    { id: 'split', label: 'Split View' },
                    { id: 'code', label: 'Code Explorer' },
                    { id: 'chat', label: 'Chat Only' },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setWorkspaceMode(mode.id)}
                    className={`whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      workspaceMode === mode.id
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
            >
              {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>
      )}

      {/* Main Viewport */}
      <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {activeTab === 'landing' ? (
          <RepoLandingView
            isLoading={isLoadingRepo}
            importError={importError}
            onOpenWorkspace={() => setActiveTab('workspace')}
            onOpenDependencies={() => setActiveTab('dependencies')}
            onImportGitHub={(url) => void handleImportGitHub(url)}
            onUploadZip={(file) => void handleUploadZip(file)}
            onSelectSample={(sample) => void handleSelectSample(sample)}
          />
        ) : activeTab === 'repos' ? (
          <RepoImportView
            isLoading={isLoadingRepo}
            error={importError}
            onImportGitHub={(url) => void handleImportGitHub(url)}
            onUploadZip={(file) => void handleUploadZip(file)}
            onSelectSample={(sample) => void handleSelectSample(sample)}
          />
        ) : activeTab === 'insights' ? (
          <SavedRepoInsightsView
            insights={savedInsights}
            onRemoveInsight={(id) =>
              setSavedInsights((prev) => prev.filter((item) => item.id !== id))
            }
            onJumpToCitation={handleJumpToCitation}
            onGoToWorkspace={() => setActiveTab('workspace')}
          />
        ) : activeTab === 'dependencies' ? (
          <DependencyGraphView
            analysis={repoState.analysis}
            onInspectFileInCode={(filePath) => {
              setSelectedFilePath(filePath);
              setHighlightRange(null);
              setActiveTab('workspace');
              if (workspaceMode === 'chat') setWorkspaceMode('split');
            }}
            onAskAboutHotspot={(q) => {
              setActiveTab('workspace');
              if (workspaceMode === 'code') setWorkspaceMode('split');
              void handleSendMessage(q);
            }}
          />
        ) : (
          <div
            className={`grid min-h-0 flex-1 ${
              workspaceMode === 'split' ? 'grid-cols-1 lg:grid-cols-12' : 'grid-cols-1'
            }`}
          >
            {workspaceMode !== 'chat' && (
              <section
                className={`min-h-0 overflow-hidden ${
                  workspaceMode === 'split'
                    ? 'border-b border-slate-200 lg:col-span-7 lg:border-r lg:border-b-0 dark:border-slate-800'
                    : ''
                }`}
              >
                <CodeExplorerPane
                  files={repoState.analysis.files}
                  selectedPath={selectedFilePath}
                  highlightRange={highlightRange}
                  onSelectFile={(path, range) => {
                    setSelectedFilePath(path);
                    setHighlightRange(range ?? null);
                  }}
                  onAskAboutFile={(q) => {
                    if (workspaceMode === 'code') setWorkspaceMode('split');
                    void handleSendMessage(q);
                  }}
                />
              </section>
            )}

            {workspaceMode !== 'code' && (
              <section
                className={`min-h-0 overflow-hidden ${
                  workspaceMode === 'split' ? 'lg:col-span-5' : ''
                }`}
              >
                <RepoChatPanel
                  repoName={repoState.analysis.name}
                  messages={messages}
                  starterQuestions={starterQuestions}
                  isLoading={isChatLoading}
                  savedIds={savedIds}
                  onSendMessage={(q) => void handleSendMessage(q)}
                  onClearChat={() => setMessages([])}
                  onSaveInsight={handleSaveInsight}
                  onJumpToCitation={handleJumpToCitation}
                />
              </section>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
