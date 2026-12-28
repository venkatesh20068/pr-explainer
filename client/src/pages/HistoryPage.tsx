import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { ExplanationCard } from '../components/ExplanationCard';
import { ErrorMessage, Pagination, RiskBadge, Spinner, timeAgo } from '../components/ui';
import { useAsync } from '../useAsync';

export function HistoryPage() {
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useAsync(() => api.history(page), [page]);

  return (
    <main className="page">
      <h1>History</h1>
      {loading && <Spinner />}
      {error && <ErrorMessage error={error} onRetry={reload} />}
      {data && !loading && (
        <>
          {data.items.length === 0 && (
            <p className="muted">
              No explanations yet. <Link to="/">Pick a repository</Link> to get started.
            </p>
          )}
          <ul className="list">
            {data.items.map((e) => (
              <li key={e.id} className="card list-item">
                <Link to={`/history/${e.id}`} className="list-title">
                  {e.owner}/{e.repo} #{e.prNumber}: {e.prTitle}
                </Link>{' '}
                <RiskBadge level={e.content.overallRisk} />
                <p className="muted">{e.content.summary}</p>
                <p className="muted small">{timeAgo(e.updatedAt)}</p>
              </li>
            ))}
          </ul>
          <Pagination page={data.page} hasNextPage={data.hasNextPage} onPage={setPage} />
        </>
      )}
    </main>
  );
}

export function HistoryDetailPage() {
  const { id = '' } = useParams();
  const { data, error, loading } = useAsync(() => api.explanation(id), [id]);

  return (
    <main className="page">
      <p className="breadcrumbs">
        <Link to="/history">History</Link>
      </p>
      {loading && <Spinner />}
      {error && <ErrorMessage error={error} />}
      {data && !loading && (
        <>
          <h1>
            {data.owner}/{data.repo} #{data.prNumber}: {data.prTitle}
          </h1>
          <p>
            <Link to={`/repos/${data.owner}/${data.repo}/pulls/${data.prNumber}`}>Open the PR →</Link>
          </p>
          <ExplanationCard explanation={data} />
        </>
      )}
    </main>
  );
}
