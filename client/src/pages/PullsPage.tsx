import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { ErrorMessage, Pagination, Spinner, timeAgo } from '../components/ui';
import { useAsync } from '../useAsync';

export function PullsPage() {
  const { owner = '', repo = '' } = useParams();
  const [state, setState] = useState<'open' | 'closed'>('open');
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useAsync(() => api.pulls(owner, repo, state, page), [owner, repo, state, page]);

  function switchState(next: 'open' | 'closed') {
    setState(next);
    setPage(1);
  }

  return (
    <main className="page">
      <p className="breadcrumbs">
        <Link to="/">Repositories</Link> / {owner}/{repo}
      </p>
      <h1>Pull requests</h1>

      <div className="tabs" role="tablist">
        {(['open', 'closed'] as const).map((s) => (
          <button
            key={s}
            role="tab"
            aria-selected={state === s}
            className={`tab ${state === s ? 'active' : ''}`}
            onClick={() => switchState(s)}
          >
            {s === 'open' ? 'Open' : 'Closed'}
          </button>
        ))}
      </div>

      {loading && <Spinner />}
      {error && <ErrorMessage error={error} onRetry={reload} />}
      {data && !loading && (
        <>
          {data.items.length === 0 && <p className="muted">No {state} pull requests.</p>}
          <ul className="list">
            {data.items.map((p) => (
              <li key={p.number} className="card list-item">
                <Link to={`/repos/${owner}/${repo}/pulls/${p.number}`} className="list-title">
                  #{p.number} {p.title}
                </Link>
                {p.draft && <span className="badge">draft</span>}
                {p.merged && <span className="badge badge-merged">merged</span>}
                <p className="muted small">
                  by {p.author ?? 'unknown'} · updated {timeAgo(p.updatedAt)}
                </p>
              </li>
            ))}
          </ul>
          <Pagination page={data.page} hasNextPage={data.hasNextPage} onPage={setPage} />
        </>
      )}
    </main>
  );
}
