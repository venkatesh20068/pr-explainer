import { type FormEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { ErrorMessage, Pagination, Spinner, timeAgo } from '../components/ui';
import { useAsync } from '../useAsync';

const REPO_PATTERN = /^([A-Za-z0-9._-]{1,100})\/([A-Za-z0-9._-]{1,100})$/;

export function ReposPage() {
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useAsync(() => api.repos(page), [page]);
  const navigate = useNavigate();
  const [input, setInput] = useState('');
  const [inputError, setInputError] = useState<string>();

  function openRepo(e: FormEvent) {
    e.preventDefault();
    // Accept "owner/repo" or a full GitHub URL.
    const cleaned = input
      .trim()
      .replace(/^https?:\/\/github\.com\//, '')
      .replace(/\/+$/, '');
    const match = REPO_PATTERN.exec(cleaned);
    if (!match) return setInputError('Use the format owner/repo, e.g. facebook/react');
    navigate(`/repos/${match[1]}/${match[2]}`);
  }

  return (
    <main className="page">
      <h1>Your repositories</h1>

      <form className="open-repo card" onSubmit={openRepo}>
        <label htmlFor="repo-input">Open any public repository</label>
        <div className="row">
          <input
            id="repo-input"
            placeholder="owner/repo"
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setInputError(undefined);
            }}
          />
          <button className="btn" type="submit">
            Open
          </button>
        </div>
        {inputError && <p className="field-error">{inputError}</p>}
      </form>

      {loading && <Spinner />}
      {error && <ErrorMessage error={error} onRetry={reload} />}
      {data && !loading && (
        <>
          {data.items.length === 0 && <p className="muted">No repositories found.</p>}
          <ul className="list">
            {data.items.map((r) => (
              <li key={r.fullName} className="card list-item">
                <Link to={`/repos/${r.owner}/${r.name}`} className="list-title">
                  {r.fullName}
                </Link>
                {r.private && <span className="badge">private</span>}
                {r.description && <p className="muted">{r.description}</p>}
                <p className="muted small">
                  {r.language ?? 'Unknown language'} · updated {timeAgo(r.updatedAt)}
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
