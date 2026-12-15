import { createStore } from 'zustand/vanilla';

export function createSubtitlePlaybackStore() {
  return createStore(set => ({
    currentTime: 0,
    activeSegmentId: '',
    setPlaybackPosition: (currentTime, activeSegmentId) => set(state => {
      const nextId = activeSegmentId ?? state.activeSegmentId;
      if (Object.is(state.currentTime, currentTime) && state.activeSegmentId === nextId) return state;
      return { currentTime, activeSegmentId: nextId };
    }),
    setActiveSegmentId: update => set(state => {
      const activeSegmentId = typeof update === 'function' ? update(state.activeSegmentId) : update;
      return state.activeSegmentId === activeSegmentId ? state : { activeSegmentId };
    }),
  }));
}
