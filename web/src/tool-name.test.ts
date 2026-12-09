// ABOUTME: Tests for a tool's name: the one suggested from a photo's file name and the one kept from what was typed.
// ABOUTME: Also the name as part of a file name, and the name a tool's exported files take.
import { describe, expect, it } from 'vitest';
import { exportName, fileSafe, MAX_TOOL_NAME, suggestedName, toolName } from './tool-name';

describe('suggestedName', () => {
  it('is the photo\'s file name without its extension', () => {
    expect(suggestedName('IMG_4032.HEIC')).toBe('IMG_4032');
    expect(suggestedName('jst-wc240.jpeg')).toBe('jst-wc240');
  });

  it('drops the last extension only', () => {
    expect(suggestedName('crimper.v2.png')).toBe('crimper.v2');
  });

  it('is the whole file name when it has no extension', () => {
    expect(suggestedName('crimper')).toBe('crimper');
  });

  it('is no longer than a tool\'s name can be', () => {
    expect(suggestedName(`${'a'.repeat(60)}.jpg`)).toBe('a'.repeat(MAX_TOOL_NAME));
  });
});

describe('toolName', () => {
  it('is what was typed, without the spaces around it', () => {
    expect(toolName('  JST WC-240 ')).toBe('JST WC-240');
  });

  it('is empty when nothing but spaces was typed', () => {
    expect(toolName('')).toBe('');
    expect(toolName('   ')).toBe('');
  });

  it('is cut to the longest name a tool can have', () => {
    expect(toolName(`  ${'a'.repeat(60)}`)).toBe('a'.repeat(MAX_TOOL_NAME));
  });
});

describe('fileSafe', () => {
  it('is the name itself when a file name can hold it', () => {
    expect(fileSafe('JST WC-240')).toBe('JST WC-240');
  });

  it('has nothing a file name cannot hold', () => {
    expect(fileSafe('1/4" driver')).toBe('1-4- driver');
    expect(fileSafe('a/b\\c:d*e?f"g<h>i|j')).toBe('a-b-c-d-e-f-g-h-i-j');
    expect(fileSafe('  ')).toBe('');
  });
});

describe('exportName', () => {
  it('is an uploaded tool\'s name, as a file name can hold it', () => {
    expect(exportName({ id: 'up-3f9c21ab', label: 'JST WC-240' }, true)).toBe('JST WC-240');
    expect(exportName({ id: 'up-3f9c21ab', label: '1/4" driver' }, true)).toBe('1-4- driver');
  });

  it('is a built-in tool\'s id', () => {
    expect(exportName({ id: 'groovejoint', label: 'Groove-joint pliers' }, false)).toBe('groovejoint');
  });

  it('is an uploaded tool\'s id when its name leaves nothing for a file name', () => {
    expect(exportName({ id: 'up-3f9c21ab', label: '  ' }, true)).toBe('up-3f9c21ab');
  });
});
