import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import desktopFlow from '../assets/learning-agent/learning-flow-desktop.svg';
import desktopDarkFlow from '../assets/learning-agent/learning-flow-desktop-dark.svg';
import mobileFlow from '../assets/learning-agent/learning-flow-mobile.svg';
import mobileDarkFlow from '../assets/learning-agent/learning-flow-mobile-dark.svg';
import { useSettingsStore } from '../stores/settingsStore';
import styles from './LearningAgentIntroductionDialog.module.css';

const flowImages = {
  light: { desktop: desktopFlow, mobile: mobileFlow },
  dark: { desktop: desktopDarkFlow, mobile: mobileDarkFlow },
};

function FlowDiagram({ theme, onExpand }: { theme: 'light' | 'dark'; onExpand?: () => void }) {
  const [failed, setFailed] = useState(false);
  const { desktop, mobile } = flowImages[theme];

  if (failed) {
    return (
      <p className={styles.imageError} role="status">
        流程图暂时无法加载，可打开原图查看：
        <a href={desktop} target="_blank" rel="noreferrer">电脑版</a>
        <a href={mobile} target="_blank" rel="noreferrer">手机版</a>
      </p>
    );
  }

  const description = '英语学习助手流程：设置词书和学习数量；先复习已学词，完成听音拼写、搭配填空并查看结果；再逐词学习新词，认识单词、学习搭配、拼写、中译英、查看 AI 批改、听例句选词；最后查看包含新学和复习表现的本轮总结并提出建议。也可以只复习或只学新词。';

  if (onExpand) {
    return (
      <button type="button" className={styles.preview} onClick={onExpand}
        aria-label="放大查看完整学习流程" aria-haspopup="dialog" aria-controls="agent-flow-viewer">
        <img className={styles.previewImage} src={desktop} width={960} height={1376}
          onError={() => setFailed(true)} alt={description} />
        <span className={styles.previewHint}>点击放大查看</span>
      </button>
    );
  }

  return (
    <picture className={styles.diagram}>
      <source media="(min-width: 900px)" srcSet={desktop} width={960} height={1376} />
      <img src={mobile} width={400} height={2702} onError={() => setFailed(true)}
        alt={description} />
    </picture>
  );
}

function FlowDiagramViewer({ theme, onClose }: { theme: 'light' | 'dark'; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const element = dialog.current;
    const previousFocus = document.activeElement;
    const introduction = element?.parentElement;
    element?.showModal();
    close.current?.focus();
    return () => {
      element?.close();
      const returnTarget = previousFocus instanceof HTMLElement && previousFocus.isConnected
        ? previousFocus
        : introduction?.querySelector<HTMLButtonElement>('[aria-controls="agent-flow-viewer"]');
      if (returnTarget?.isConnected) returnTarget.focus();
    };
  }, []);

  return (
    <dialog ref={dialog} id="agent-flow-viewer" className={`${styles.dialog} ${styles.viewer}`}
      aria-labelledby="agent-flow-viewer-title"
      onCancel={(event) => { event.preventDefault(); event.stopPropagation(); onClose(); }}>
      <header className={styles.header}>
        <h2 id="agent-flow-viewer-title">完整学习流程</h2>
        <button ref={close} type="button" className={styles.close} onClick={onClose}>返回介绍</button>
      </header>
      <div className={styles.viewerBody} tabIndex={0} role="region" aria-label="放大的学习流程图">
        <FlowDiagram key={theme} theme={theme} />
      </div>
    </dialog>
  );
}

export default function LearningAgentIntroductionDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const theme = useSettingsStore((state) => state.theme);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    const previousOverflow = document.body.style.overflow;
    element?.showModal();
    title.current?.focus();
    document.body.style.overflow = 'hidden';
    return () => {
      element?.close();
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  return (
    <dialog ref={dialog} id="agent-introduction" className={styles.dialog}
      aria-labelledby="agent-introduction-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <header className={styles.header}>
        <h2 ref={title} tabIndex={-1} id="agent-introduction-title">什么是英语学习 Agent？</h2>
        <button type="button" className={styles.close} onClick={onClose}>关闭</button>
      </header>
      <div className={styles.body} tabIndex={0} role="region" aria-label="功能介绍内容">
        <div className={styles.overview}>
          <div className={styles.description}>
            <section className={styles.copy} aria-label="英语学习 Agent 介绍">
              <p>围绕词书组织学习与复习的 AI 助手：按你设置的新学和复习词数练习，提供作答反馈，并在一轮结束后整理学习小结。</p>
            </section>
            <section className={styles.copy} aria-labelledby="agent-introduction-comparison">
              <h3 id="agent-introduction-comparison">和百词斩背单词有什么区别？</h3>
              <p>在百词斩常见的看词义、例句和做题记词体验基础上，进一步练习把词用进句子。</p>
              <ul>
                <li><strong>练用法</strong>：新词练搭配和中译英，复习练拼写与填空。</li>
                <li><strong>看反馈</strong>：翻译有 AI 评语和建议译法，可修改再提交。</li>
                <li><strong>看总结</strong>：回顾新学与复习表现，找到需要加强的地方。</li>
              </ul>
            </section>
            <div className={styles.feedback}>
              <div className={styles.feedbackCopy}>
                <p className={styles.feedbackTitle}>有建议？欢迎告诉我们</p>
                <p id="agent-introduction-feedback" className={styles.feedbackDescription}>
                  采纳后，可获赠<strong className={styles.feedbackReward}>额外会员时长</strong>。
                </p>
              </div>
              <Link className={styles.feedbackLink} to="/page/feedback" aria-describedby="agent-introduction-feedback">提个建议</Link>
            </div>
          </div>
          <section className={styles.flow} aria-labelledby="agent-introduction-flow">
            <h3 id="agent-introduction-flow" className={styles.flowTitle}>完整流程</h3>
            <FlowDiagram key={theme} theme={theme} onExpand={() => setExpanded(true)} />
          </section>
        </div>
      </div>
      {expanded && <FlowDiagramViewer theme={theme} onClose={() => setExpanded(false)} />}
    </dialog>
  );
}
