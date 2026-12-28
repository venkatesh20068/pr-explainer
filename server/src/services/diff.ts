import type { PullFile } from './github.js';

export interface DiffBuildResult {
  /** Unified-diff-like text sent to the model. */
  text: string;
  /** True if anything was cut to stay within the budget. */
  truncated: boolean;
  /** Files listed by name only (lock files, binaries, files beyond the budget). */
  skippedFiles: string[];
}

export const MAX_CHARS_PER_FILE = 8_000;

/** Generated files that add noise and cost but rarely need explaining. */
const NOISE_PATTERNS = [
  /(^|\/)package-lock\.json$/,
  /(^|\/)yarn\.lock$/,
  /(^|\/)pnpm-lock\.yaml$/,
  /(^|\/)bun\.lockb?$/,
  /(^|\/)Cargo\.lock$/,
  /(^|\/)poetry\.lock$/,
  /(^|\/)composer\.lock$/,
  /(^|\/)go\.sum$/,
  /\.min\.(js|css)$/,
  /\.map$/,
];

export function isNoiseFile(filename: string): boolean {
  return NOISE_PATTERNS.some((re) => re.test(filename));
}

/**
 * Builds the diff text for the model within a character budget.
 * - noise files and files without a patch (binary / too big) are listed by name only
 * - each file is capped at MAX_CHARS_PER_FILE
 * - the total is capped at maxChars
 */
export function buildDiff(files: PullFile[], maxChars: number): DiffBuildResult {
  const parts: string[] = [];
  const skippedFiles: string[] = [];
  let used = 0;
  let truncated = false;

  for (const file of files) {
    const header = `--- ${file.filename} (${file.status}, +${file.additions} -${file.deletions})\n`;

    if (!file.patch || isNoiseFile(file.filename)) {
      skippedFiles.push(file.filename);
      continue;
    }

    let patch = file.patch;
    if (patch.length > MAX_CHARS_PER_FILE) {
      patch = `${patch.slice(0, MAX_CHARS_PER_FILE)}\n[... file diff truncated ...]`;
      truncated = true;
    }

    const chunk = `${header}${patch}\n`;
    if (used + chunk.length > maxChars) {
      truncated = true;
      skippedFiles.push(file.filename);
      continue; // a smaller later file may still fit
    }
    parts.push(chunk);
    used += chunk.length;
  }

  if (skippedFiles.length > 0) {
    parts.push(`\nFiles changed but not shown (generated, binary or over budget): ${skippedFiles.join(', ')}\n`);
  }
  return { text: parts.join('\n'), truncated, skippedFiles };
}
