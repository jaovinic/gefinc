import { serverTodayIso } from './server-today';

describe('serverTodayIso', () => {
  it('é o dia de São Paulo, não o do aparelho nem o de UTC', () => {
    expect(serverTodayIso(new Date('2026-12-16T02:59:59Z'))).toBe('2026-12-15');
    expect(serverTodayIso(new Date('2026-12-16T03:00:00Z'))).toBe('2026-12-16');
    expect(serverTodayIso(new Date('2027-01-01T01:00:00Z'))).toBe('2026-12-31');
  });
});
