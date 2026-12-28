import { describe, expect, it } from 'vitest';
import { SET_USER_MODE, padAt, padNote, paletteEntry, relative } from './push2';

// Expected values are the examples in Ableton's Push 2 interface manual.
describe('push 2 mapping', () => {
  it('numbers the pads from bottom left to top right', () => {
    expect(padNote(0, 0)).toBe(36);
    expect(padNote(0, 7)).toBe(43);
    expect(padNote(7, 7)).toBe(99);
    expect(padAt(99)).toEqual({ row: 7, col: 7 });
    expect(padAt(44)).toEqual({ row: 1, col: 0 });
    expect(padAt(35)).toBeUndefined();
    expect(padAt(100)).toBeUndefined();
  });

  it('reads encoder turns', () => {
    expect(relative(1)).toBe(1);
    expect(relative(20)).toBe(20);
    expect(relative(127)).toBe(-1);
    expect(relative(124)).toBe(-4);
  });

  it('builds the user mode message', () => {
    expect(SET_USER_MODE).toEqual([0xf0, 0x00, 0x21, 0x1d, 0x01, 0x01, 0x0a, 0x01, 0xf7]);
  });

  it('builds a palette entry the way the manual does', () => {
    // manual: index 125 set to 0/0/255 with white 126
    expect(paletteEntry(125, 0, 0, 255, 126)).toEqual([
      0xf0, 0x00, 0x21, 0x1d, 0x01, 0x01, 0x03, 0x7d, 0x00, 0x00, 0x00, 0x00, 0x7f, 0x01, 0x7e, 0x00, 0xf7,
    ]);
  });
});
