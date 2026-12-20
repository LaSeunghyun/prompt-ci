/**
 * YAML prompt file loader with ${ENV_VAR} interpolation and glob-based
 * multi-file loading.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, join, extname } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { PromptFileSchema } from '../schema.js';
import type { PromptFile } from '../types.js';

// ---------------------------------------------------------------------------
// ENV interpolation
// ---------------------------------------------------------------------------

/** Replace ${ENV_VAR} placeholders with process.env values. */
function interpolateEnv(value: string): string {
  return value.replace(/\$\{([^}]+)\}/g, (_match, name: string) => {
    return process.env[name] ?? '';
  });
}

/** Recursively walk an unknown value and apply env interpolation to strings. */
function walkEnv(node: unknown): unknown {
  if (typeof node === 'string') return interpolateEnv(node);
  if (Array.isArray(node)) return node.map(walkEnv);
  if (node !== null && typeof node === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      out[k] = walkEnv(v);
    }
    return out;
  }
  return node;
}

// ---------------------------------------------------------------------------
// Single file loader
// ---------------------------------------------------------------------------

/**
 * Load and validate a single YAML prompt file.
 * Throws ZodError on validation failure or on YAML parse errors.
 */
export function loadPromptFile(filePath: string): PromptFile {
  const absPath = resolve(filePath);
  const raw = readFileSync(absPath, 'utf-8');
  const parsed = parseYaml(raw) as unknown;
  const withEnv = walkEnv(parsed);
  const result = PromptFileSchema.parse(withEnv);
  return result as PromptFile;
}

// ---------------------------------------------------------------------------
// Glob-based multi-file loader (no external glob lib)
// ---------------------------------------------------------------------------

/**
 * Minimal glob matching supporting:
 *   - `**` to match any number of path segments
 *   - `*`  to match any characters within a single segment
 *   - `?`  to match a single character within a segment
 */
function globToRegex(pattern: string): RegExp {
  // Normalise separators
  const normalised = pattern.replace(/\\/g, '/');
  let regex = '';
  let i = 0;
  while (i < normalised.length) {
    const ch = normalised[i];
    if (ch === '*' && normalised[i + 1] === '*') {
      // ** — match any path including slashes
      regex += '.*';
      i += 2;
      // consume optional trailing slash
      if (normalised[i] === '/') i++;
    } else if (ch === '*') {
      // * — match anything except slash
      regex += '[^/]*';
      i++;
    } else if (ch === '?') {
      regex += '[^/]';
      i++;
    } else if ('.+^${}()|[]\\'.includes(ch)) {
      regex += '\\' + ch;
      i++;
    } else {
      regex += ch;
      i++;
    }
  }
  return new RegExp('^' + regex + '$');
}

/** Dependency and VCS folders are never scanned for prompt files. */
const SKIP_DIRS = new Set(['node_modules', '.git']);

/** Recursively collect all files under a directory. Missing or unreadable folders yield no files. */
function collectFiles(dir: string): string[] {
  const results: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return results;
  }
  for (const entry of entries) {
    const full = join(dir, entry);
    let stat: ReturnType<typeof statSync>;
    try {
      stat = statSync(full);
    } catch {
      continue; // broken symlink or file removed while scanning
    }
    if (stat.isDirectory()) {
      if (SKIP_DIRS.has(entry)) continue;
      results.push(...collectFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

const isYaml = (file: string): boolean => {
  const ext = extname(file).toLowerCase();
  return ext === '.yaml' || ext === '.yml';
};

/**
 * Load all YAML prompt files matching the given glob pattern.
 * The pattern is resolved relative to cwd. An exact file path is also accepted.
 */
export function loadPromptFiles(globPattern: string): PromptFile[] {
  const cwd = process.cwd().replace(/\\/g, '/');
  const absPattern = resolve(globPattern.replace(/\\/g, '/')).replace(/\\/g, '/');

  // The part of the resolved pattern before the first wildcard is the base directory to scan
  const firstWild = absPattern.search(/[*?]/);
  const baseDir =
    firstWild === -1
      ? absPattern
      : absPattern.slice(0, absPattern.lastIndexOf('/', firstWild));

  // Path traversal protection: reject patterns that escape cwd
  const cwdPrefix = cwd.endsWith('/') ? cwd : cwd + '/';
  if (baseDir !== cwd && !baseDir.startsWith(cwdPrefix)) {
    throw new Error(
      `Glob pattern escapes working directory: "${globPattern}" resolves to "${baseDir}"`,
    );
  }

  // No wildcard: the pattern names a single file
  if (firstWild === -1) {
    if (!isYaml(baseDir)) return [];
    try {
      if (!statSync(baseDir).isFile()) return [];
    } catch {
      return [];
    }
    return [loadPromptFile(baseDir)];
  }

  const re = globToRegex(absPattern);
  const allFiles = collectFiles(baseDir);

  const matched = allFiles.filter((f) => re.test(f.replace(/\\/g, '/')));

  const results: PromptFile[] = [];
  for (const file of matched) {
    if (!isYaml(file)) continue;
    results.push(loadPromptFile(file));
  }
  return results;
}
