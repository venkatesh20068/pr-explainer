import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, type Explanation, setUnauthorizedHandler } from '../src/api';
import { ExplanationCard } from '../src/components/ExplanationCard';
import { LoginPage } from '../src/pages/LoginPage';

const explanation: Explanation = {
  id: 'e1',
  owner: 'acme',
  repo: 'api',
  prNumber: 7,
  prTitle: 'Add rate limiting',
  headSha: 'abcdef1234567',
  content: {
    summary: 'Adds rate limiting to login.',
    keyChanges: ['New middleware'],
    risks: [{ level: 'high', description: 'Could lock out users behind NAT' }],
    suggestedTests: ['Send 11 requests and expect 429'],
    overallRisk: 'medium',
  },
  truncated: false,
  filesChanged: 3,
  model: 'gemini-2.5-flash',
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  cached: true,
};

describe('LoginPage', () => {
  it('links to the server OAuth endpoint', () => {
    render(<LoginPage />);
    expect(screen.getByRole('link', { name: /sign in with github/i })).toHaveAttribute('href', '/auth/login');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows a friendly login error', () => {
    render(<LoginPage loginError="invalid_state" />);
    expect(screen.getByRole('alert')).toHaveTextContent(/expired or was tampered/i);
  });
});

describe('ExplanationCard', () => {
  it('renders all sections', () => {
    render(<ExplanationCard explanation={explanation} />);
    expect(screen.getByText('Adds rate limiting to login.')).toBeInTheDocument();
    expect(screen.getByText('New middleware')).toBeInTheDocument();
    expect(screen.getByText(/Could lock out users/)).toBeInTheDocument();
    expect(screen.getByText('Send 11 requests and expect 429')).toBeInTheDocument();
    expect(screen.getByText('medium risk')).toBeInTheDocument();
    expect(screen.getByText(/Saved explanation/)).toBeInTheDocument();
    expect(screen.getByText(/commit abcdef1/)).toBeInTheDocument();
  });

  it('shows a warning when the diff was truncated', () => {
    render(<ExplanationCard explanation={{ ...explanation, truncated: true }} />);
    expect(screen.getByText(/only part of the diff/i)).toBeInTheDocument();
  });

  it('renders HTML from the AI as plain text (XSS guardrail, AC-7)', () => {
    const evil = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
    const { container } = render(
      <ExplanationCard explanation={{ ...explanation, content: { ...explanation.content, summary: evil, keyChanges: [evil] } }} />,
    );
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
    expect(screen.getAllByText(evil)).toHaveLength(2);
  });
});

describe('api client', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('turns error responses into ApiError and reports 401s', async () => {
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'Please sign in.' } }), { status: 401 })),
    );
    await expect(api.me()).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED', message: 'Please sign in.' });
    expect(onUnauthorized).toHaveBeenCalledOnce();
  });

  it('sends explain as a JSON POST with the refresh flag', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(explanation), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await api.explain('acme', 'api', 7, true);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/repos/acme/api/pulls/7/explain',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ refresh: true }), credentials: 'same-origin' }),
    );
  });

  it('reports network failures clearly', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))),
    );
    const err = await api.repos().catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe('NETWORK');
  });
});
