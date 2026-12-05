import { afterEach, describe, expect, it, vi } from 'vitest'
import { testGitHubConnection } from '../src/sync/github'

afterEach(() => vi.unstubAllGlobals())

describe('GitHub data repository visibility', () => {
  it('returns the default branch for a confirmed private repository', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
      private: true,
      default_branch: 'trunk'
    })))

    await expect(testGitHubConnection('owner', 'data', 'mock-token'))
      .resolves.toEqual({ defaultBranch: 'trunk' })
  })

  it('rejects a public repository with a clear message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ private: false })))

    await expect(testGitHubConnection('owner', 'data', 'mock-token'))
      .rejects.toThrow('目标 GitHub 仓库是公开仓库，无法用于同步。请改选私有仓库后重试。')
  })

  it.each([{}, { private: 'true' }])('rejects unconfirmed visibility (%j)', async (metadata) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(metadata)))

    await expect(testGitHubConnection('owner', 'data', 'mock-token'))
      .rejects.toThrow('无法确认目标 GitHub 仓库为私有仓库。')
  })

  it.each([
    { status: 401, kind: 'auth' },
    { status: 404, kind: 'notfound' }
  ])('retains the existing error for HTTP $status', async ({ status, kind }) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status })))

    await expect(testGitHubConnection('owner', 'data', 'mock-token'))
      .rejects.toMatchObject({ status, kind })
  })
})
