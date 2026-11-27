import JSZip from 'jszip';
import { shouldIncludeRepoPath } from '../shared/repoAnalyzer.ts';
import type { RepoFileInput } from '../shared/repoTypes.ts';

const MAX_FILES = 250;
const MAX_FILE_BYTES = 350_000;

function stripCommonRootFolder(paths: string[]): string[] {
  if (paths.length === 0) return paths;
  const firstSlash = paths[0].indexOf('/');
  if (firstSlash <= 0) return paths;
  const candidatePrefix = paths[0].slice(0, firstSlash + 1);
  const allSharePrefix = paths.every((p) => p.startsWith(candidatePrefix));
  return allSharePrefix ? paths.map((p) => p.slice(candidatePrefix.length)) : paths;
}

export async function extractRepoFromZipBuffer(
  buffer: ArrayBuffer | Uint8Array,
  archiveName: string
): Promise<{ name: string; rawFiles: RepoFileInput[] }> {
  const zip = await JSZip.loadAsync(buffer);
  const candidateEntries: { rawPath: string; entry: JSZip.JSZipObject }[] = [];

  zip.forEach((relativePath, zipEntry) => {
    if (!zipEntry.dir) {
      candidateEntries.push({ rawPath: relativePath, entry: zipEntry });
    }
  });

  const strippedPaths = stripCommonRootFolder(candidateEntries.map((e) => e.rawPath));
  const rawFiles: RepoFileInput[] = [];

  for (let i = 0; i < candidateEntries.length; i++) {
    const cleanPath = strippedPaths[i].replace(/\\/g, '/').replace(/^\/+/, '');
    if (!shouldIncludeRepoPath(cleanPath)) continue;

    const bytes = await candidateEntries[i].entry.async('uint8array');
    if (bytes.byteLength > MAX_FILE_BYTES) continue;

    // Skip binary files containing null bytes
    let isBinary = false;
    const checkLen = Math.min(bytes.length, 512);
    for (let b = 0; b < checkLen; b++) {
      if (bytes[b] === 0) {
        isBinary = true;
        break;
      }
    }
    if (isBinary) continue;

    const content = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    rawFiles.push({ path: cleanPath, content });

    if (rawFiles.length >= MAX_FILES) break;
  }

  if (rawFiles.length === 0) {
    throw new Error(
      'No supported source files (.ts, .js, .py, .go, .rs, .java, etc.) were found inside the zip archive.'
    );
  }

  return {
    name: archiveName.replace(/\.zip$/i, ''),
    rawFiles,
  };
}
