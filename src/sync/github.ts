export interface GitHubConfig {
  owner: string
  repo: string
  token: string
  branch: string
}

export class GitHubApiError extends Error {
  readonly status: number
  readonly kind: 'auth' | 'notfound' | 'conflict' | 'empty' | 'network' | 'other'

  constructor(
    status: number,
    kind: GitHubApiError['kind'],
    message: string
  ) {
    super(message)
    this.name = 'GitHubApiError'
    this.status = status
    this.kind = kind
  }
}

const API_BASE = 'https://api.github.com'

function authHeaders(token: string, extra?: Record<string, string>): HeadersInit {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    ...extra
  }
}

async function ghFetch(
  url: string,
  token: string,
  init: RequestInit = {},
  extraHeaders?: Record<string, string>
): Promise<Response> {
  try {
    return await fetch(url, {
      cache: 'no-store',
      ...init,
      headers: authHeaders(token, extraHeaders)
    })
  } catch {
    throw new GitHubApiError(0, 'network', '网络异常，无法连接 GitHub。请检查网络后重试。')
  }
}

function throwForStatus(status: number, context: string): never {
  if (status === 401 || status === 403) {
    throw new GitHubApiError(
      status,
      'auth',
      'GitHub 令牌无效、已过期或权限不足（需对目标仓库授予 Contents: Read and write），同步已暂停。请在「设置」更新令牌。'
    )
  }
  if (status === 404) {
    throw new GitHubApiError(
      404,
      'notfound',
      '找不到目标 GitHub 仓库或路径，请检查 owner、repo 及令牌授权范围。'
    )
  }
  if (status === 422) {
    throw new GitHubApiError(422, 'conflict', '远端分支有新提交（非 fast-forward）。')
  }
  throw new GitHubApiError(
    status,
    'other',
    `GitHub API 调用失败（${context}，HTTP ${status}）。`
  )
}

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary)
}

export async function testGitHubConnection(
  owner: string,
  repo: string,
  token: string
): Promise<{ defaultBranch: string }> {
  const res = await ghFetch(
    `${API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    token,
    { cache: 'no-store' }
  )
  if (!res.ok) {
    throwForStatus(res.status, '测试连接')
  }
  const data = (await res.json()) as { default_branch?: string; private?: boolean } | null
  if (data?.private !== true) {
    const reason = data?.private === false
      ? '目标 GitHub 仓库是公开仓库，无法用于同步。'
      : '无法确认目标 GitHub 仓库为私有仓库。'
    throw new GitHubApiError(res.status, 'other', `${reason}请改选私有仓库后重试。`)
  }
  return { defaultBranch: data.default_branch || 'main' }
}

export async function getBranchHead(
  cfg: GitHubConfig
): Promise<{ emptyRepo: true } | { emptyRepo: false; commitSha: string }> {
  const res = await ghFetch(
    `${API_BASE}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(
      cfg.repo
    )}/git/refs/heads/${encodeURIComponent(cfg.branch)}`,
    cfg.token
  )
  if (res.status === 404 || res.status === 409) {
    return { emptyRepo: true }
  }
  if (!res.ok) {
    throwForStatus(res.status, '读取分支引用')
  }
  const data = (await res.json()) as { object?: { sha?: string } }
  if (!data.object?.sha) {
    return { emptyRepo: true }
  }
  return { emptyRepo: false, commitSha: data.object.sha }
}

export interface RemoteTreeInfo {
  treeSha: string
  blobShas: Record<string, string>
}

export async function getRecursiveTree(
  cfg: GitHubConfig,
  commitSha: string
): Promise<RemoteTreeInfo> {
  // First fetch commit to get exact tree sha
  const commitRes = await ghFetch(
    `${API_BASE}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(
      cfg.repo
    )}/git/commits/${commitSha}`,
    cfg.token
  )
  if (!commitRes.ok) {
    throwForStatus(commitRes.status, '读取提交信息')
  }
  const commitData = (await commitRes.json()) as { tree?: { sha?: string } }
  const treeSha = commitData.tree?.sha ?? commitSha

  const treeRes = await ghFetch(
    `${API_BASE}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(
      cfg.repo
    )}/git/trees/${treeSha}?recursive=1`,
    cfg.token
  )
  if (!treeRes.ok) {
    throwForStatus(treeRes.status, '读取文件树')
  }
  const treeData = (await treeRes.json()) as {
    sha: string
    tree?: { path: string; type: string; sha: string }[]
  }
  const blobShas: Record<string, string> = {}
  for (const item of treeData.tree ?? []) {
    if (item.type === 'blob') {
      blobShas[item.path] = item.sha
    }
  }
  return { treeSha: treeData.sha, blobShas }
}

export async function getRawFileContent(
  cfg: GitHubConfig,
  path: string,
  ref?: string
): Promise<string> {
  const encodedPath = path
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/')
  const targetRef = ref || cfg.branch
  const res = await ghFetch(
    `${API_BASE}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(
      cfg.repo
    )}/contents/${encodedPath}?ref=${encodeURIComponent(targetRef)}`,
    cfg.token,
    {},
    { Accept: 'application/vnd.github.raw+json' }
  )
  if (!res.ok) {
    throwForStatus(res.status, `读取文件 ${path}`)
  }
  return res.text()
}

export async function initializeEmptyRepo(
  cfg: GitHubConfig,
  initialIndexJson: string,
  deviceShortId: string
): Promise<{ commitSha: string; blobSha: string }> {
  const res = await ghFetch(
    `${API_BASE}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(
      cfg.repo
    )}/contents/wordbooks/index.json`,
    cfg.token,
    {
      method: 'PUT',
      body: JSON.stringify({
        message: `sync: init wordbooks/index.json (device ${deviceShortId})`,
        content: utf8ToBase64(initialIndexJson),
        branch: cfg.branch
      })
    }
  )
  if (!res.ok) {
    throwForStatus(res.status, '初始化空仓库')
  }
  const data = (await res.json()) as {
    commit?: { sha?: string }
    content?: { sha?: string }
  }
  return {
    commitSha: data.commit?.sha ?? '',
    blobSha: data.content?.sha ?? ''
  }
}

export interface FileCommitChange {
  path: string
  /** null means delete this file from tree */
  content: string | null
}

export async function commitFilesBatch(
  cfg: GitHubConfig,
  parentCommitSha: string,
  baseTreeSha: string,
  changes: FileCommitChange[],
  message: string
): Promise<{ commitSha: string; newBlobShas: Record<string, string | null> }> {
  const newBlobShas: Record<string, string | null> = {}
  const treeEntries: {
    path: string
    mode: '100644'
    type: 'blob'
    sha: string | null
  }[] = []

  for (const change of changes) {
    if (change.content === null) {
      treeEntries.push({
        path: change.path,
        mode: '100644',
        type: 'blob',
        sha: null
      })
      newBlobShas[change.path] = null
    } else {
      const blobRes = await ghFetch(
        `${API_BASE}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(
          cfg.repo
        )}/git/blobs`,
        cfg.token,
        {
          method: 'POST',
          body: JSON.stringify({
            content: change.content,
            encoding: 'utf-8'
          })
        }
      )
      if (!blobRes.ok) {
        throwForStatus(blobRes.status, `创建 blob ${change.path}`)
      }
      const blobData = (await blobRes.json()) as { sha: string }
      treeEntries.push({
        path: change.path,
        mode: '100644',
        type: 'blob',
        sha: blobData.sha
      })
      newBlobShas[change.path] = blobData.sha
    }
  }

  const treeRes = await ghFetch(
    `${API_BASE}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(
      cfg.repo
    )}/git/trees`,
    cfg.token,
    {
      method: 'POST',
      body: JSON.stringify({
        base_tree: baseTreeSha,
        tree: treeEntries
      })
    }
  )
  if (!treeRes.ok) {
    throwForStatus(treeRes.status, '创建新文件树')
  }
  const newTree = (await treeRes.json()) as { sha: string }

  const commitRes = await ghFetch(
    `${API_BASE}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(
      cfg.repo
    )}/git/commits`,
    cfg.token,
    {
      method: 'POST',
      body: JSON.stringify({
        message,
        tree: newTree.sha,
        parents: [parentCommitSha]
      })
    }
  )
  if (!commitRes.ok) {
    throwForStatus(commitRes.status, '创建提交')
  }
  const newCommit = (await commitRes.json()) as { sha: string }

  const refRes = await ghFetch(
    `${API_BASE}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(
      cfg.repo
    )}/git/refs/heads/${encodeURIComponent(cfg.branch)}`,
    cfg.token,
    {
      method: 'PATCH',
      body: JSON.stringify({
        sha: newCommit.sha,
        force: false
      })
    }
  )
  if (!refRes.ok) {
    throwForStatus(refRes.status, '更新分支引用')
  }

  return { commitSha: newCommit.sha, newBlobShas }
}
