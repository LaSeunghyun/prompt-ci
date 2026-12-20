import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadPromptFiles } from '../parser/loader.js';

function promptYaml(name: string): string {
  return [`name: ${name}`, 'model: gpt-4o-mini', `template: "Hello from ${name}"`, ''].join('\n');
}

describe('loadPromptFiles', () => {
  let projectDir: string;
  let previousCwd: string;

  beforeEach(() => {
    previousCwd = process.cwd();
    projectDir = mkdtempSync(join(tmpdir(), 'prompt-ci-loader-'));

    writeFileSync(join(projectDir, 'root.prompt.yaml'), promptYaml('root'));
    writeFileSync(join(projectDir, 'notes.txt'), 'not a prompt');

    mkdirSync(join(projectDir, 'prompts', 'nested'), { recursive: true });
    writeFileSync(join(projectDir, 'prompts', 'top.prompt.yaml'), promptYaml('top'));
    writeFileSync(join(projectDir, 'prompts', 'nested', 'deep.prompt.yaml'), promptYaml('deep'));
    writeFileSync(join(projectDir, 'prompts', 'nested', 'deep.yml'), promptYaml('deep-yml'));

    mkdirSync(join(projectDir, 'evals'), { recursive: true });
    writeFileSync(join(projectDir, 'evals', 'one.prompt.yaml'), promptYaml('one'));

    mkdirSync(join(projectDir, 'node_modules', 'dep'), { recursive: true });
    writeFileSync(join(projectDir, 'node_modules', 'dep', 'dep.prompt.yaml'), promptYaml('dep'));

    process.chdir(projectDir);
  });

  afterEach(() => {
    process.chdir(previousCwd);
    rmSync(projectDir, { recursive: true, force: true });
  });

  const names = (glob: string): string[] =>
    loadPromptFiles(glob)
      .map((p) => p.name)
      .sort();

  it('loads files matching a nested glob', () => {
    expect(names('prompts/**/*.prompt.yaml')).toEqual(['deep', 'top']);
  });

  it('loads a single prompt from an exact file path', () => {
    expect(names('prompts/nested/deep.prompt.yaml')).toEqual(['deep']);
    expect(names('root.prompt.yaml')).toEqual(['root']);
  });

  it('accepts both .yaml and .yml extensions', () => {
    expect(names('prompts/**/*.yml')).toEqual(['deep-yml']);
  });

  it('scans the working directory for a top-level *.prompt.yaml glob', () => {
    expect(names('*.prompt.yaml')).toEqual(['root']);
  });

  it('scans the working directory for a **/*.prompt.yaml glob, skipping node_modules', () => {
    expect(names('**/*.prompt.yaml')).toEqual(['deep', 'one', 'root', 'top']);
  });

  it('returns an empty list when the base directory does not exist', () => {
    expect(names('nope/**/*.prompt.yaml')).toEqual([]);
  });

  it('returns an empty list when an exact path does not exist', () => {
    expect(names('prompts/missing.prompt.yaml')).toEqual([]);
  });

  it('returns an empty list when an exact path is not a YAML file', () => {
    expect(names('notes.txt')).toEqual([]);
  });

  it('returns an empty list for a directory passed without a wildcard', () => {
    expect(names('prompts')).toEqual([]);
  });

  it('rejects globs that escape the working directory', () => {
    expect(() => loadPromptFiles('../outside/*.yaml')).toThrow(/escapes working directory/);
    expect(() => loadPromptFiles('/etc/*.yaml')).toThrow(/escapes working directory/);
  });
});
