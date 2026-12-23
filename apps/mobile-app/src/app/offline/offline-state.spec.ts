import { OfflineState } from './offline-state';

describe('OfflineState', () => {
  it('queued sem motivo conta como offline e incrementa queuedCount', () => {
    const state = new OfflineState();
    state.queued();
    expect(state.lastQueueReason()).toBe('offline');
    expect(state.queuedCount()).toBe(1);
  });

  it('queued registra o motivo manutenção e o próximo sobrescreve', () => {
    const state = new OfflineState();
    state.queued('maintenance');
    expect(state.lastQueueReason()).toBe('maintenance');
    state.queued();
    expect(state.lastQueueReason()).toBe('offline');
    expect(state.queuedCount()).toBe(2);
  });

  it('serverWrote conta e carimba a escrita; o fim da sessão esquece o carimbo, sem voltar o contador', () => {
    const state = new OfflineState();
    state.serverWrote();

    expect(state.writes()).toBe(1);
    expect(state.lastWriteAt).toBeGreaterThan(0);
    expect(state.mutationCount()).toBe(0);
    state.reset();
    expect(state.lastWriteAt).toBe(0);
    expect(state.writes()).toBe(1);
  });
});
