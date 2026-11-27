import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, FileCode2, Folder, Search, X } from 'lucide-react';
import type { RepoFile } from '../shared/repoTypes.ts';

interface CodeExplorerPaneProps {
  files: RepoFile[];
  selectedPath: string;
  highlightRange: { startLine: number; endLine: number } | null;
  onSelectFile: (path: string, range?: { startLine: number; endLine: number } | null) => void;
  onAskAboutFile: (question: string) => void;
}

export function CodeExplorerPane({
  files,
  selectedPath,
  highlightRange,
  onSelectFile,
  onAskAboutFile,
}: CodeExplorerPaneProps) {
  const [treeFilter, setTreeFilter] = useState('');
  const lineRefs = useRef<Record<number, HTMLDivElement | null>>({});

  const activeFile = useMemo(
    () => files.find((f) => f.path === selectedPath) ?? files[0],
    [files, selectedPath]
  );

  const filteredFiles = useMemo(() => {
    const q = treeFilter.trim().toLowerCase();
    if (!q) return files;
    return files.filter((f) => f.path.toLowerCase().includes(q));
  }, [files, treeFilter]);

  const groupedFolders = useMemo(() => {
    const groups = new Map<string, RepoFile[]>();
    for (const f of filteredFiles) {
      const lastSlash = f.path.lastIndexOf('/');
      const folder = lastSlash === -1 ? '(root)' : f.path.slice(0, lastSlash);
      const list = groups.get(folder) ?? [];
      list.push(f);
      groups.set(folder, list);
    }
    return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [filteredFiles]);

  useEffect(() => {
    if (!highlightRange) return;
    const targetEl = lineRefs.current[highlightRange.startLine];
    if (targetEl) {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [highlightRange, activeFile?.path]);

  const codeLines = useMemo(() => {
    if (!activeFile) return [];
    return activeFile.content.split(/\r?\n/);
  }, [activeFile]);

  return (
    <div className="grid h-full min-h-0 grid-cols-1 overflow-hidden bg-white md:grid-cols-12 dark:bg-slate-900">
      {/* Left File Tree (4 cols) */}
      <aside className="flex min-h-0 flex-col border-b border-slate-200 bg-slate-50/70 md:col-span-4 md:border-r md:border-b-0 dark:border-slate-800 dark:bg-slate-950/70">
        <div className="border-b border-slate-200 p-2.5 dark:border-slate-800">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={treeFilter}
              onChange={(e) => setTreeFilter(e.target.value)}
              placeholder="Filter files..."
              aria-label="Filter repository files"
              className="w-full rounded-md border border-slate-200 bg-white py-1.5 pr-7 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
            {treeFilter && (
              <button
                type="button"
                onClick={() => setTreeFilter('')}
                aria-label="Clear file filter"
                className="absolute top-1/2 right-2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2">
          {groupedFolders.length === 0 ? (
            <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">
              No files match &ldquo;{treeFilter}&rdquo;
            </div>
          ) : (
            <div className="space-y-3">
              {groupedFolders.map(([folder, folderFiles]) => (
                <div key={folder} className="space-y-0.5">
                  <div className="flex items-center gap-1.5 px-2 py-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    <Folder className="h-3 w-3 shrink-0 text-slate-400" />
                    <span className="truncate">{folder}</span>
                  </div>
                  {folderFiles.map((file) => {
                    const base = file.path.split('/').pop() ?? file.path;
                    const isSelected = activeFile?.path === file.path;
                    return (
                      <button
                        key={file.path}
                        type="button"
                        onClick={() => onSelectFile(file.path, null)}
                        className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors ${
                          isSelected
                            ? 'bg-blue-50 font-semibold text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                            : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800/60'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <FileCode2 className="h-3.5 w-3.5 shrink-0 opacity-60" />
                          <span className="truncate">{base}</span>
                        </span>
                        <span className="shrink-0 font-mono text-[10px] tabular-nums text-slate-400 dark:text-slate-500">
                          {file.lines}L
                        </span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </div>
      </aside>

      {/* Right Code Viewer (8 cols) */}
      <div className="flex min-h-0 flex-col md:col-span-8">
        {activeFile ? (
          <>
            {/* File Metadata Header */}
            <div className="space-y-2 border-b border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2 text-xs">
                  <span className="truncate font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {activeFile.path}
                  </span>
                  <span className="text-slate-400" aria-hidden="true">
                    ·
                  </span>
                  <span className="whitespace-nowrap font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {activeFile.language} · {activeFile.lines} lines · CC {activeFile.cyclomaticComplexity}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onAskAboutFile(
                      `Explain the responsibilities, control flow, and dependencies of ${activeFile.path} with exact line references.`
                    )
                  }
                  className="whitespace-nowrap rounded border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:border-blue-600 hover:text-blue-600 dark:border-slate-700 dark:text-slate-300 dark:hover:border-blue-400 dark:hover:text-blue-400"
                >
                  Explain file
                </button>
              </div>

              {(activeFile.imports.length > 0 || activeFile.importedBy.length > 0) && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                  {activeFile.imports.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-slate-600 dark:text-slate-300">Imports:</span>
                      {activeFile.imports.map((imp) => (
                        <button
                          key={imp}
                          type="button"
                          onClick={() => onSelectFile(imp, null)}
                          className="inline-flex items-center gap-0.5 font-mono text-blue-600 hover:underline dark:text-blue-400"
                        >
                          <ChevronRight className="h-3 w-3" />
                          {imp.split('/').pop()}
                        </button>
                      ))}
                    </div>
                  )}
                  {activeFile.importedBy.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-slate-600 dark:text-slate-300">Used by:</span>
                      {activeFile.importedBy.map((caller) => (
                        <button
                          key={caller}
                          type="button"
                          onClick={() => onSelectFile(caller, null)}
                          className="font-mono text-emerald-700 hover:underline dark:text-emerald-400"
                        >
                          {caller.split('/').pop()}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Numbered Source Code Lines */}
            <div className="flex-1 overflow-auto bg-slate-50/40 py-3 font-mono text-[12px] leading-6 dark:bg-slate-950">
              {codeLines.map((lineText, idx) => {
                const lineNum = idx + 1;
                const isHighlighted =
                  highlightRange !== null &&
                  lineNum >= highlightRange.startLine &&
                  lineNum <= highlightRange.endLine;

                return (
                  <div
                    key={lineNum}
                    ref={(el) => {
                      lineRefs.current[lineNum] = el;
                    }}
                    className={`flex px-3 ${
                      isHighlighted
                        ? 'bg-blue-100/80 dark:bg-blue-900/40'
                        : 'hover:bg-slate-100/70 dark:hover:bg-slate-900/80'
                    }`}
                  >
                    <span
                      className={`mr-4 w-10 shrink-0 select-none text-right tabular-nums ${
                        isHighlighted
                          ? 'font-semibold text-blue-700 dark:text-blue-300'
                          : 'text-slate-400 dark:text-slate-600'
                      }`}
                    >
                      {lineNum}
                    </span>
                    <pre className="whitespace-pre text-slate-800 dark:text-slate-200">
                      {lineText || ' '}
                    </pre>
                  </div>
                );
              })}
            </div>
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center p-6 text-xs text-slate-500">
            Select a file to view its source code.
          </div>
        )}
      </div>
    </div>
  );
}
