import type { Explanation } from '../api';
import { RiskBadge, timeAgo } from './ui';

/**
 * Renders an AI explanation. SECURITY: all AI text is rendered as React text nodes
 * (auto-escaped). Never inject raw HTML here: the content is untrusted.
 */
export function ExplanationCard({ explanation }: { explanation: Explanation }) {
  const { content } = explanation;
  return (
    <article className="card explanation" aria-label="AI explanation">
      <header className="explanation-header">
        <h2>AI explanation</h2>
        <RiskBadge level={content.overallRisk} />
      </header>

      {explanation.truncated && (
        <div className="alert alert-warn">This PR is large: only part of the diff was sent to the AI. Review the rest manually.</div>
      )}

      <section>
        <h3>Summary</h3>
        <p>{content.summary}</p>
      </section>

      <section>
        <h3>Key changes</h3>
        <ul>
          {content.keyChanges.map((c, i) => (
            <li key={i}>{c}</li>
          ))}
        </ul>
      </section>

      <section>
        <h3>Risks</h3>
        {content.risks.length === 0 ? (
          <p className="muted">No significant risks identified.</p>
        ) : (
          <ul className="risks">
            {content.risks.map((r, i) => (
              <li key={i} className={`risk risk-border-${r.level}`}>
                <RiskBadge level={r.level} /> {r.description}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h3>Suggested tests</h3>
        <ul className="checklist">
          {content.suggestedTests.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ul>
      </section>

      <footer className="muted small">
        {explanation.cached ? 'Saved explanation' : 'Freshly generated'} · {explanation.model} · {explanation.filesChanged} files · commit{' '}
        {explanation.headSha.slice(0, 7)} · {timeAgo(explanation.updatedAt)}
        <br />
        AI-generated. It can be wrong, so always check the diff yourself.
      </footer>
    </article>
  );
}
