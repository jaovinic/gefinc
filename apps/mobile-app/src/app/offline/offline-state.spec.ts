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
});
