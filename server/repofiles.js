// Files in one GitHub repository, through GitHub's REST API: the inbox where the phone leaves its
// changes for the PC. The web copy runs this in the browser too, so nothing here uses Node.js.

const TIMEOUT_MS = 20_000;

/** A request GitHub refused, or that never got there (`status` 0). */
export class RepoError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.status = status;
  }
}

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** `repo`: "owner/name". `token`: a fine-grained access token that may read and write its contents. */
export function createRepoFiles({ repo, token, api = 'https://api.github.com', fetch = globalThis.fetch }) {
  let expires = null;

  async function request(method, path, { body, accept = 'application/vnd.github+json', etag, allow = [] } = {}) {
    let res;
    try {
      res = await fetch(`${api}${path}`, {
        method,
        // GitHub lets browsers keep answers for a minute; a file's version must be the current one.
        cache: 'no-store',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          Accept: accept,
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
          ...(etag ? { 'If-None-Match': etag } : {}),
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      throw new RepoError('Could not reach GitHub');
    }
    expires = res.headers.get('github-authentication-token-expiration') ?? expires;
    if (res.ok || allow.includes(res.status)) return res;
    if (res.status === 401) throw new RepoError('GitHub no longer accepts the token (expired or deleted)', 401);
    if (res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0')) {
      throw new RepoError('GitHub asks to wait before the next request', 429);
    }
    if (res.status === 403) throw new RepoError(`The token may not do that in ${repo}`, 403);
    if (res.status === 404) throw new RepoError(`The token does not open ${repo}`, 404);
    throw new RepoError(`GitHub answered ${res.status}`, res.status);
  }

  const contents = path => `/repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}`;

  async function shaOf(path) {
    const res = await request('GET', contents(path), { allow: [404] });
    return res.status === 404 ? null : (await res.json()).sha;
  }

  return {
    repo,
    /** When the token stops working, as GitHub last said ("2027-01-23 20:00:00 UTC"), or null. */
    expires: () => expires,

    /** The repository's own record; throws when the token does not open it. */
    about: async () => (await request('GET', `/repos/${repo}`)).json(),

    /** Names of private repositories the token opens (at most 100), or [] where GitHub does not say. */
    async privateRepos() {
      const res = await request('GET', '/user/repos?visibility=private&per_page=100', { allow: [403, 404] });
      return res.ok ? (await res.json()).map(r => r.full_name) : [];
    },

    /** The files of a folder: { etag, files: [{ name, sha }] }, or { unchanged: true } since `etag`. */
    async list(folder, { etag = null } = {}) {
      const res = await request('GET', contents(folder), { etag, allow: [304, 404] });
      if (res.status === 304) return { unchanged: true };
      if (res.status === 404) {
        await request('GET', `/repos/${repo}`); // no such folder yet, or no such repository for this token
        return { etag: null, files: [] };
      }
      const files = (await res.json()).filter(f => f.type === 'file').map(({ name, sha }) => ({ name, sha }));
      return { etag: res.headers.get('etag'), files };
    },

    /** The bytes of a file version. */
    async read(sha) {
      const res = await request('GET', `/repos/${repo}/git/blobs/${sha}`, { accept: 'application/vnd.github.raw+json' });
      return new Uint8Array(await res.arrayBuffer());
    },

    /** Replace a file. `sha`: the version last written, if known. Returns the new version's. */
    async write(path, bytes, { message, sha = null }) {
      const put = version =>
        request('PUT', contents(path), {
          body: { message, content: toBase64(bytes), ...(version ? { sha: version } : {}) },
          allow: [409, 422],
        });
      let res = await put(sha);
      // Written by someone else since, or there already: replace the version it has now.
      if (!res.ok) res = await put(await shaOf(path));
      if (!res.ok) throw new RepoError(`GitHub answered ${res.status}`, res.status);
      return (await res.json()).content.sha;
    },
  };
}
