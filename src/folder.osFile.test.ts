import { describe, expect, it } from 'vitest';

import { isOsFile } from './index';

describe('isOsFile', () => {
  it.each(['desktop.ini', 'Thumbs.db', '.DS_Store'])('with the system file %s, says it is one', (name) => {
    expect(isOsFile(name)).toBe(true);
  });

  it('with a bank export, says it is not one', () => {
    expect(isOsFile('2026-11-05_2026-11-25.xlsx')).toBe(false);
  });
});
