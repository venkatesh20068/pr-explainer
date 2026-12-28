import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, type Explanation } from '../api';
import { ExplanationCard } from '../components/ExplanationCard';
import { ErrorMessage, Spinner } from '../components/ui';
import { useAsync } from '../useAsync';

export function PullPage() {
  const { owner = '', repo = '', number = '' } = useParams();
  const prNumber = Number(number);
  const { data, error, loading, reload } = useAsync(() => api.pull(owner, repo, prNumber), [owner, repo, prNumber]);

  const [explanation, setExplanation] = useState<Explanation | null>(null);
  const [explaining, setExplaining] = useState(false);
  const [explainError, setExplainError] = useState<Error>();

  // Show the saved explanation (if any) as soon as the PR loads.
  useEffect(() => setExplanation(data?.explanation ?? null), [data]);

  async function explain(refresh: boolean) {
    setExplaining(true);
    setExplainError(undefined);
    try {
      setExplanation(await api.explain(owner, repo, prNumber, refresh));
    } catch (e) {
      setExplainError(e as Error);
    } finally {
      setExplaining(false);
    }
  }

  return (
    <main className="page">
      <p className="breadcrumbs">
        <Link to="/">Repositories</Link> / <Link to={`/repos/${owner}/${repo}`}>{`${owner}/${repo}`}</Link> / #{number}
      </p>

      {loading && <Spinner />}
      {error && <ErrorMessage error={error} onRetry={reload} />}
      {data && !loading && (
        <>
          <section className="card pr-header">
            <h1>
              #{data.pull.number} {data.pull.title}
            </h1>
            <p className="muted">
              {data.pull.author ?? 'unknown'} wants to merge <code>{data.pull.headRef}</code> into <code>{data.pull.baseRef}</code>
            </p>
            <p className="stats">
              <span className="add">+{data.pull.additions}</span> <span className="del">−{data.pull.deletions}</span> ·{' '}
              {data.pull.changedFiles} files ·{' '}
              <a href={data.pull.htmlUrl} target="_blank" rel="noopener noreferrer">
                View on GitHub ↗
              </a>
            </p>
            <div className="row">
              {!explanation ? (
                <button className="btn" disabled={explaining} onClick={() => explain(false)}>
                  {explaining ? 'Explaining…' : '✨ Explain this PR'}
                </button>
              ) : (
                <button className="btn btn-secondary" disabled={explaining} onClick={() => explain(true)}>
                  {explaining ? 'Regenerating…' : '↻ Regenerate'}
                </button>
              )}
            </div>
          </section>

          {explaining && <Spinner label="Gemini is reading the diff… (usually 5–20 seconds)" />}
          {explainError && <ErrorMessage error={explainError} />}
          {explanation && !explaining && <ExplanationCard explanation={explanation} />}
        </>
      )}
    </main>
  );
}
