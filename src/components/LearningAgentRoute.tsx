import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ROUTES } from '../constants';
import { useLearningAccess } from '../hooks/useLearningAccess';
import styles from './LearningAgentRoute.module.css';

export default function LearningAgentRoute({ children }: { children: ReactNode }) {
  const { access, checking, error, refresh } = useLearningAccess();
  if (access?.allowed) return children;
  return (
    <div className={styles.page}>
      <section className={styles.card} aria-labelledby="agent-access-title">
        <h1 id="agent-access-title">英语学习 Agent</h1>
        {checking ? <p role="status">正在校验会员权限…</p> : error ? (
          <div role="alert">
            <p>{error}</p>
            <button type="button" onClick={() => void refresh()}>重新校验</button>
          </div>
        ) : (
          <>
            <p>Agent 学习需要有效的月度、季度、半年度、年度、赠送或试用会员。</p>
            <p>已有学习进度会保留，历史学习小结仍可查看和下载。</p>
            <button type="button" onClick={() => void refresh()}>重新校验会员</button>
          </>
        )}
        <nav className={styles.actions} aria-label="会员与学习记录">
          <Link to={ROUTES.VIP_CENTER}>前往会员中心</Link>
          <Link to="/page/learning-agent/summaries">查看历史小结</Link>
        </nav>
      </section>
    </div>
  );
}
