import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { createLearningAccessMonitor } from '../services/learningAccess';
import { accountSession } from '../services/accountSession';
import { useAuthStore } from '../stores/authStore';
import { learningAgentService } from '../services/learningAgentService';

export function useLearningAccess() {
  const accountVersion = useAuthStore(accountSession.getVersion);
  const monitor = useMemo(() => createLearningAccessMonitor(async (signal) => {
    const access = await learningAgentService.getAccess(signal);
    accountSession.assertCurrent(accountVersion);
    return access;
  }), [accountVersion]);
  const state = useSyncExternalStore(monitor.subscribe, monitor.getSnapshot, monitor.getSnapshot);
  useEffect(() => monitor.start(), [monitor]);
  return { ...state, refresh: monitor.refresh };
}
