import { useRef, useState } from 'react';
import { ArrowRight, FolderArchive, GitBranch, Upload } from 'lucide-react';
import { SAMPLE_REPOS, type SampleRepoDef } from '../data/sampleRepos.ts';

interface RepoImportViewProps {
  isLoading: boolean;
  error: string | null;
  onImportGitHub: (url: string) => void;
  onUploadZip: (file: File) => void;
  onSelectSample: (sample: SampleRepoDef) => void;
}

export function RepoImportView({
  isLoading,
  error,
  onImportGitHub,
  onUploadZip,
  onSelectSample,
}: RepoImportViewProps) {
  const [githubUrl, setGithubUrl] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleGitHubSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!githubUrl.trim() || isLoading) return;
    onImportGitHub(githubUrl.trim());
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onUploadZip(file);
  };

  return (
    <div className="flex-1 overflow-y-auto px-6 py-10">
      <div className="mx-auto grid max-w-6xl items-start gap-10 lg:grid-cols-12">
        {/* Left: GitHub URL + Zip Dropzone */}
        <div className="space-y-6 lg:col-span-7">
          <div className="space-y-2">
            <h1 className="text-3xl font-bold tracking-tight text-slate-900 [text-wrap:balance] dark:text-slate-100">
              Load a GitHub repository or .zip archive
            </h1>
            <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              Index source files, build the module dependency graph, compute complexity &amp; commit hotspots, and inspect exact code citations.
            </p>
          </div>

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
              {error}
            </div>
          )}

          {/* Public GitHub URL Form */}
          <form
            onSubmit={handleGitHubSubmit}
            className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
          >
            <label
              htmlFor="github-repo-input"
              className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100"
            >
              <GitBranch className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              Public GitHub repository URL or owner/repo
            </label>
            <div className="flex flex-col gap-2.5 sm:flex-row">
              <input
                id="github-repo-input"
                type="text"
                value={githubUrl}
                onChange={(e) => setGithubUrl(e.target.value)}
                placeholder="https://github.com/expressjs/express or owner/repo"
                className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <button
                type="submit"
                disabled={!githubUrl.trim() || isLoading}
                className="shrink-0 whitespace-nowrap rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
              >
                {isLoading ? 'Analyzing...' : 'Analyze GitHub Repo'}
              </button>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Fetches the default branch archive and recent commit history to map file churn hotspots.
            </p>
          </form>

          {/* Zip Archive Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`rounded-xl border border-dashed p-9 text-center transition-colors ${
              isDragging
                ? 'border-blue-600 bg-blue-50/60 dark:border-blue-500 dark:bg-blue-950/20'
                : 'border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-900'
            }`}
          >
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
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
              <Upload className="h-5 w-5" />
            </div>
            <div className="mt-4 space-y-1">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Drag and drop a repository .zip archive
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Automatically skips node_modules, dist, .git, lockfiles, and binaries (indexes up to 250 source files)
              </p>
            </div>
            <div className="mt-5">
              <button
                type="button"
                disabled={isLoading}
                onClick={() => fileInputRef.current?.click()}
                className="whitespace-nowrap rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                Select .zip archive
              </button>
            </div>
          </div>
        </div>

        {/* Right: Sample Codebases */}
        <div className="space-y-4 lg:col-span-5">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Sample repositories
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Explore multi-file architectures with pre-indexed commit churn right away.
            </p>
          </div>

          <div className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
            {SAMPLE_REPOS.map((repo) => (
              <div
                key={repo.id}
                className="p-4 transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <FolderArchive className="h-4 w-4 shrink-0 text-slate-400" />
                    <h3 className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {repo.title}
                    </h3>
                  </div>
                  <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {repo.name} · {repo.techSummary}
                  </div>
                  <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    {repo.description}
                  </p>
                </div>
                <div className="mt-3">
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={() => onSelectSample(repo)}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold text-blue-600 transition-colors hover:text-blue-700 disabled:opacity-50 dark:text-blue-400 dark:hover:text-blue-300"
                  >
                    Open in workbench
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
