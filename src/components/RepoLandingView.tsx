import { useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowRight,
  Check,
  FileCode2,
  FolderArchive,
  GitBranch,
  GitCommit,
  Network,
  Sparkles,
  Upload,
} from 'lucide-react';
import { SAMPLE_REPOS, type SampleRepoDef } from '../data/sampleRepos.ts';
import { analyzeRepository } from '../shared/repoAnalyzer.ts';

interface RepoLandingViewProps {
  isLoading: boolean;
  importError: string | null;
  onOpenWorkspace: () => void;
  onOpenDependencies: () => void;
  onImportGitHub: (url: string) => void;
  onUploadZip: (file: File) => void;
  onSelectSample: (sample: SampleRepoDef) => void;
}

const HERO_IMAGE = '/src/assets/images/hero_codebase_atlas_1795784323023.jpg';
const DEP_TREE_IMAGE = '/src/assets/images/bento_dependency_tree_1795784323398.jpg';
const HOTSPOTS_IMAGE = '/src/assets/images/bento_commit_hotspots_1795784325345.jpg';

interface PreviewScenario {
  id: string;
  label: string;
  prompt: string;
  toolUsed: string;
  citation: string;
  insight: string;
  bars: { label: string; value: number; unit: string }[];
}

function ResilientImage({
  src,
  alt,
  className,
  fallbackTitle,
}: {
  src: string;
  alt: string;
  className?: string;
  fallbackTitle: string;
}) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-slate-900 via-slate-800 to-blue-950 p-6 text-center ${className ?? ''}`}
      >
        <Network className="h-8 w-8 text-blue-400" />
        <span className="mt-2 text-xs font-medium text-slate-300">{fallbackTitle}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

export function RepoLandingView({
  isLoading,
  importError,
  onOpenWorkspace,
  onOpenDependencies,
  onImportGitHub,
  onUploadZip,
  onSelectSample,
}: RepoLandingViewProps) {
  const [activeScenarioIdx, setActiveScenarioIdx] = useState(0);
  const [githubInput, setGithubInput] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const sampleAnalysis = useMemo(() => {
    const s = SAMPLE_REPOS[0];
    return analyzeRepository({
      name: s.name,
      sourceType: 'sample',
      rawFiles: s.rawFiles,
      commits: s.commits,
    });
  }, []);

  const scenarios = useMemo<PreviewScenario[]>(() => {
    const topHotspots = sampleAnalysis.topHotspots.slice(0, 4);
    const byComplexity = [...sampleAnalysis.files]
      .sort((a, b) => b.cyclomaticComplexity - a.cyclomaticComplexity)
      .slice(0, 4);
    const byCoupling = [...sampleAnalysis.files]
      .sort((a, b) => b.importedBy.length - a.importedBy.length)
      .slice(0, 4);

    return [
      {
        id: 'hotspots',
        label: 'Commit Hotspots',
        prompt: 'Which files have the highest combined commit churn and complexity risk?',
        toolUsed: 'get_complexity_hotspots(sortBy: "hotspotScore")',
        citation: 'src/services/ledgerService.ts:19-56',
        insight: `${topHotspots[0]?.path} scores ${topHotspots[0]?.hotspotScore} across ${topHotspots[0]?.commitCount} commits and CC ${topHotspots[0]?.cyclomaticComplexity}.`,
        bars: topHotspots.map((h) => ({
          label: h.path.split('/').pop() ?? h.path,
          value: h.hotspotScore,
          unit: 'score',
        })),
      },
      {
        id: 'complexity',
        label: 'Complexity',
        prompt: 'Which modules contain the densest branching and control flow?',
        toolUsed: 'get_complexity_hotspots(sortBy: "cyclomaticComplexity")',
        citation: 'src/services/fraudEngine.ts:9-44',
        insight: `${byComplexity[0]?.path} leads with cyclomatic complexity ${byComplexity[0]?.cyclomaticComplexity} across ${byComplexity[0]?.lines} lines.`,
        bars: byComplexity.map((f) => ({
          label: f.path.split('/').pop() ?? f.path,
          value: f.cyclomaticComplexity,
          unit: 'CC',
        })),
      },
      {
        id: 'coupling',
        label: 'Module Coupling',
        prompt: 'Which core modules have the highest fan-in across the codebase?',
        toolUsed: 'get_dependency_graph()',
        citation: 'src/services/auditLogger.ts:9-19',
        insight: `${byCoupling[0]?.path} is imported by ${byCoupling[0]?.importedBy.length} downstream modules, making it a critical architectural hub.`,
        bars: byCoupling.map((f) => ({
          label: f.path.split('/').pop() ?? f.path,
          value: f.importedBy.length,
          unit: 'callers',
        })),
      },
    ];
  }, [sampleAnalysis]);

  const currentScenario = scenarios[activeScenarioIdx] ?? scenarios[0];
  const maxBarValue = Math.max(...currentScenario.bars.map((b) => b.value), 1);

  const handleGitHubSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!githubInput.trim() || isLoading) return;
    onImportGitHub(githubInput.trim());
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onUploadZip(file);
  };

  return (
    <div className="flex-1 overflow-y-auto bg-slate-50 dark:bg-slate-950">
      <input
        ref={fileInputRef}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onUploadZip(file);
          e.target.value = '';
        }}
      />

      {/* Section 1: Centered Hero + Interactive Showcase + Capability Strip */}
      <section className="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto max-w-7xl px-6 py-12 lg:py-16">
          <div className="space-y-10">
            {/* Centered Editorial Headline */}
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
              className="mx-auto flex max-w-3xl flex-col items-center space-y-6 text-center"
            >
              <div className="space-y-4">
                <p className="text-xs font-medium tracking-wide text-blue-600 dark:text-blue-400">
                  Codebase Intelligence · Dependency Trees · Commit Hotspots
                </p>
                <h1 className="mx-auto max-w-3xl text-4xl font-bold tracking-tight text-slate-900 [text-wrap:balance] sm:text-5xl lg:text-6xl dark:text-slate-100">
                  Map every dependency, hotspot, and line of code.
                </h1>
                <p className="mx-auto max-w-2xl text-base leading-relaxed text-slate-600 dark:text-slate-400">
                  Upload a repository archive or paste a GitHub URL to trace module imports, rank complexity and commit churn, and ask architectural questions answered with exact file paths and line references.
                </p>
              </div>

              {importError && (
                <div className="w-full max-w-xl rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
                  {importError}
                </div>
              )}

              {/* Quick GitHub URL + Primary CTAs */}
              <form
                onSubmit={handleGitHubSubmit}
                className="flex w-full max-w-xl flex-col gap-2.5 sm:flex-row"
              >
                <div className="relative flex-1">
                  <GitBranch className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={githubInput}
                    onChange={(e) => setGithubInput(e.target.value)}
                    placeholder="https://github.com/owner/repo or owner/repo"
                    aria-label="GitHub repository URL"
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2.5 pr-3 pl-9 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!githubInput.trim() || isLoading}
                  className="shrink-0 whitespace-nowrap rounded-lg bg-blue-600 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
                >
                  {isLoading ? 'Indexing repo...' : 'Analyze GitHub URL'}
                </button>
              </form>

              <div className="flex flex-wrap items-center justify-center gap-4">
                <button
                  type="button"
                  onClick={onOpenWorkspace}
                  className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700"
                >
                  Open live workbench
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Upload .zip archive
                </button>
              </div>
            </motion.div>

            {/* Centered Hero Visual + Interactive Live Hotspot Preview */}
            <motion.div
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, delay: 0.06, ease: [0.16, 1, 0.3, 1] }}
              className="relative mx-auto min-h-[360px] max-w-5xl overflow-hidden rounded-xl border border-slate-200 bg-slate-950 dark:border-slate-800"
            >
              <ResilientImage
                src={HERO_IMAGE}
                alt="Layered glass architecture blocks linked by cobalt optical dependency fibers"
                fallbackTitle="CodeAtlas Architecture Workbench"
                className="absolute inset-0 h-full w-full object-cover opacity-80"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/70 to-slate-950/25" />

              <div className="relative flex h-full flex-col justify-between p-5 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[11px] font-medium text-slate-300">
                    {sampleAnalysis.name} · {sampleAnalysis.totalFiles} files · {sampleAnalysis.commits.length} commits
                  </span>
                  <div className="flex items-center gap-1 rounded-lg bg-slate-900/90 p-1 backdrop-blur-sm">
                    {scenarios.map((sc, idx) => (
                      <button
                        key={sc.id}
                        type="button"
                        onClick={() => setActiveScenarioIdx(idx)}
                        className={`whitespace-nowrap rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          idx === activeScenarioIdx
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        {sc.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="mt-8 rounded-lg border border-white/15 bg-slate-950/85 p-4 backdrop-blur-md">
                  <AnimatePresence mode="wait">
                    <motion.div
                      key={currentScenario.id}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.18 }}
                      className="space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1">
                          <div className="text-xs font-medium text-slate-100">
                            &ldquo;{currentScenario.prompt}&rdquo;
                          </div>
                          <div className="font-mono text-[11px] text-blue-400">
                            {currentScenario.toolUsed}
                          </div>
                        </div>
                        <span className="font-mono text-[11px] text-emerald-400">
                          {currentScenario.citation}
                        </span>
                      </div>

                      <div className="space-y-2 pt-1">
                        {currentScenario.bars.map((bar) => {
                          const widthPct = Math.max(8, Math.round((bar.value / maxBarValue) * 100));
                          return (
                            <div key={bar.label} className="space-y-1">
                              <div className="flex items-center justify-between text-xs">
                                <span className="font-mono text-slate-300">{bar.label}</span>
                                <span className="font-mono font-semibold tabular-nums text-white">
                                  {bar.value} {bar.unit}
                                </span>
                              </div>
                              <div className="h-1.5 w-full overflow-hidden rounded-xs bg-slate-800">
                                <motion.div
                                  initial={{ width: 0 }}
                                  animate={{ width: `${widthPct}%` }}
                                  transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
                                  className="h-full bg-blue-500"
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <p className="border-t border-white/10 pt-2.5 text-xs leading-relaxed text-slate-300">
                        {currentScenario.insight}
                      </p>
                    </motion.div>
                  </AnimatePresence>
                </div>
              </div>
            </motion.div>
          </div>

          {/* 4-Column Capability Strip */}
          <div className="mt-10 grid grid-cols-1 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-slate-50/70 sm:grid-cols-2 sm:divide-x sm:divide-y-0 lg:grid-cols-4 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="p-5">
              <div className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                Dependency tree
              </div>
              <div className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                Resolves relative imports, fan-in hubs, external packages, and circular cycles.
              </div>
            </div>
            <div className="p-5">
              <div className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                Commit hotspots
              </div>
              <div className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                Ranks files by commit frequency, line churn, and cyclomatic complexity score.
              </div>
            </div>
            <div className="p-5">
              <div className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                Exact line links
              </div>
              <div className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                Every AI architectural citation jumps straight to and highlights verified line ranges.
              </div>
            </div>
            <div className="p-5">
              <div className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                GitHub or .zip
              </div>
              <div className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                Fetch public GitHub repositories with commit history or drop any local project archive.
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: Asymmetric Bento Grid of Core Features */}
      <section className="mx-auto max-w-7xl px-6 py-16">
        <div className="mx-auto mb-10 max-w-2xl space-y-2 text-center">
          <h2 className="text-2xl font-bold tracking-tight text-slate-900 [text-wrap:balance] sm:text-3xl dark:text-slate-100">
            Everything built into the CodeAtlas workbench
          </h2>
          <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
            Static graph analysis, commit churn scoring, and tool-verified Gemini inspection share one unified repository index.
          </p>
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          {/* 01. Marquee Dependency Tree (col-span-2) */}
          <div className="grid overflow-hidden rounded-xl border border-slate-200 bg-white md:grid-cols-12 lg:col-span-2 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-col justify-between p-6 md:col-span-7">
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-blue-600 dark:text-blue-400">
                  <Network className="h-3.5 w-3.5" />
                  <span>01. Interactive Dependency Graph</span>
                </div>
                <h3 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
                  Trace imports, callers, and circular cycles
                </h3>
                <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                  Parses ES module, CommonJS, and Python imports across your repository, resolves internal edges, surfaces high fan-in architectural hubs, and flags circular import cycles automatically.
                </p>
              </div>

              <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
                <button
                  type="button"
                  onClick={onOpenDependencies}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400"
                >
                  Open Dependency Tree
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="relative min-h-[240px] border-t border-slate-200 md:col-span-5 md:border-t-0 md:border-l dark:border-slate-800">
              <ResilientImage
                src={DEP_TREE_IMAGE}
                alt="Isometric slate module nodes connected by cobalt filaments"
                fallbackTitle="Dependency Graph Engine"
                className="h-full w-full object-cover"
              />
            </div>
          </div>

          {/* 02. Exact Line Citations (col-span-1) */}
          <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-blue-600 dark:text-blue-400">
                <Sparkles className="h-3.5 w-3.5" />
                <span>02. Verified Architectural Chat</span>
              </div>
              <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                Answers grounded in exact lines
              </h3>
              <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                Gemini runs `search_code` and `read_file_lines` before answering, attaching clickable `file.ts:start-end` cards that scroll and highlight the Code Viewer immediately.
              </p>
            </div>

            <div className="mt-6 space-y-1.5 border-t border-slate-100 pt-4 font-mono text-[11px] dark:border-slate-800">
              <div className="text-slate-700 dark:text-slate-300">search_code / read_file_lines</div>
              <div className="text-slate-500 dark:text-slate-400">get_dependency_graph / get_commit_history</div>
            </div>
          </div>

          {/* 03. Commit Hotspots & Complexity (col-span-1) */}
          <div className="flex flex-col justify-between overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="aspect-[16/9] w-full overflow-hidden border-b border-slate-200 dark:border-slate-800">
              <ResilientImage
                src={HOTSPOTS_IMAGE}
                alt="Stepped amber, charcoal, and cobalt glass strata representing commit churn layers"
                fallbackTitle="Commit Hotspots"
                className="h-full w-full object-cover"
              />
            </div>
            <div className="space-y-2.5 p-6">
              <div className="flex items-center gap-2 text-xs font-semibold text-blue-600 dark:text-blue-400">
                <GitCommit className="h-3.5 w-3.5" />
                <span>03. Complexity &amp; Churn Hotspots</span>
              </div>
              <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                Spot risky files before they break
              </h3>
              <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                Combines per-file cyclomatic complexity, line count, fan-in coupling, and git commit churn into a sortable hotspot matrix and interactive charts.
              </p>
            </div>
          </div>

          {/* 04. File Tree + Code Viewer + Saved Insights (col-span-2) */}
          <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6 lg:col-span-2 dark:border-slate-800 dark:bg-slate-900">
            <div className="grid gap-6 md:grid-cols-2">
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-blue-600 dark:text-blue-400">
                  <FileCode2 className="h-3.5 w-3.5" />
                  <span>04. Split Code Explorer</span>
                </div>
                <h3 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
                  Browse source files alongside chat
                </h3>
                <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                  Filter directories, inspect numbered source lines, jump across `Imports` and `Used by` links, and trigger one-click file audits without leaving your thread.
                </p>
              </div>

              <div className="space-y-3 border-t border-slate-100 pt-4 md:border-t-0 md:border-l md:pt-0 md:pl-6 dark:border-slate-800">
                <div className="text-xs font-semibold text-blue-600 dark:text-blue-400">
                  05. Exportable Audits &amp; Bookmarks
                </div>
                <ul className="space-y-2.5 text-sm text-slate-600 dark:text-slate-400">
                  <li className="flex items-start gap-2">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <span>Expand any response to inspect exact tool calls and parameters.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <span>Download any generated metrics table as CSV.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <span>Save key architectural findings and line citations into Saved Insights.</span>
                  </li>
                </ul>
              </div>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-4 dark:border-slate-800">
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Pre-loaded with {sampleAnalysis.name} so you can test immediately.
              </span>
              <button
                type="button"
                onClick={onOpenWorkspace}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700"
              >
                Open Split Workspace
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Section 3: Drop .zip or Launch Any Sample Repository */}
      <section className="border-t border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto max-w-7xl px-6 py-14">
          <div className="grid items-stretch gap-8 lg:grid-cols-12">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              className={`flex flex-col justify-between rounded-xl border border-dashed p-8 transition-colors lg:col-span-5 ${
                isDragging
                  ? 'border-blue-600 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/30'
                  : 'border-slate-300 bg-slate-50/60 dark:border-slate-700 dark:bg-slate-950/50'
              }`}
            >
              <div className="space-y-2">
                <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">
                  Drop a local repository .zip
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  Drag and drop any zipped project folder here to build its dependency graph and query it in seconds.
                </p>
              </div>
              <div className="mt-6">
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
                >
                  <Upload className="h-4 w-4" />
                  {isLoading ? 'Indexing archive...' : 'Select .zip archive'}
                </button>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3 lg:col-span-7">
              {SAMPLE_REPOS.map((repo) => (
                <div
                  key={repo.id}
                  className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 transition-colors hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950 dark:hover:border-slate-700"
                >
                  <div className="space-y-2">
                    <FolderArchive className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {repo.title}
                    </h3>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {repo.techSummary}
                    </div>
                    <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                      {repo.description}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={() => onSelectSample(repo)}
                    className="mt-4 inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300"
                  >
                    Load repository
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 bg-slate-50 px-6 py-8 dark:border-slate-800 dark:bg-slate-950">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-3">
            <span className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
              CodeAtlas
            </span>
            <span aria-hidden="true">·</span>
            <span>Repository dependency, hotspot &amp; architecture workbench</span>
          </div>
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={onOpenWorkspace}
              className="hover:text-slate-900 dark:hover:text-slate-100"
            >
              Workspace
            </button>
            <button
              type="button"
              onClick={onOpenDependencies}
              className="hover:text-slate-900 dark:hover:text-slate-100"
            >
              Dependencies &amp; Hotspots
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
