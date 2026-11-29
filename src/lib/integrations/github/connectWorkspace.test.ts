import { beforeEach, describe, expect, it, vi } from 'vitest'

// Linking a GitHub account (installation) to a workspace: only that account's
// row and repositories, and the repository rule (keep the chosen one on
// reconnect, auto-pick a single one, otherwise ask -- never an arbitrary one).

type Repo = { id: number; fullName: string; htmlUrl: string; private: boolean }
const repo = (id: number): Repo => ({
  id,
  fullName: `acme/repo-${id}`,
  htmlUrl: `https://github.com/acme/repo-${id}`,
  private: false,
})

let repositories: Repo[] = []
vi.mock('@/lib/integrations/github/githubApp', () => ({
  getInstallation: async () => ({
    account: 'acme',
    manageUrl: 'https://github.com/settings/installations/1',
  }),
  listInstallationRepositories: async () => ({
    total: repositories.length,
    repositories,
  }),
}))

// This account's connection row (the query is by workspace AND installation).
let existing: { installation_id: number; repository_id: number | null } | null
// This account's workspace_github_repositories rows.
let listed: { repository_id: number }[] = []
const upsert = vi.fn()
const listUpsert = vi.fn()
const listDelete = vi.fn()
const rpc = vi.fn()
const eq = vi.fn()

type Chain = {
  eq: (column: string, value: unknown) => Chain
  in: (column: string, ids: number[]) => Promise<{ error: null }>
  maybeSingle: () => Promise<{ data: unknown; error: null }>
  then: PromiseLike<{ data: unknown; error: null }>['then']
}

// A query that can be awaited (a list) or narrowed with eq / maybeSingle.
function chain(data: () => unknown): Chain {
  const self: Chain = {
    eq: (column, value) => {
      eq(column, value)
      return self
    },
    in: async (_column, ids) => {
      listDelete(ids)
      return { error: null }
    },
    maybeSingle: async () => ({ data: existing, error: null }),
    then: (onFulfilled, onRejected) =>
      Promise.resolve({ data: data(), error: null }).then(
        onFulfilled,
        onRejected,
      ),
  }
  return self
}

vi.mock('@/lib/supabase/service', () => ({
  createServiceRoleClient: () => ({
    rpc: async (name: string, args: unknown) => {
      rpc(name, args)
      return { error: null }
    },
    from: (table: string) =>
      table === 'workspace_github_repositories'
        ? {
            select: () => chain(() => listed),
            delete: () => chain(() => null),
            upsert: async (row: unknown) => {
              listUpsert(row)
              return { error: null }
            },
          }
        : {
            select: () => chain(() => existing),
            upsert: async (row: unknown, options: unknown) => {
              upsert(row, options)
              return { error: null }
            },
          },
  }),
}))

import { connectWorkspaceInstallation } from '@/lib/integrations/github/connectWorkspace'

const connect = (installationId = 1) =>
  connectWorkspaceInstallation({
    workspaceId: 'ws-b',
    userId: 'user-1',
    installationId,
  })

const saved = () => upsert.mock.calls[0][0] as Record<string, unknown>

beforeEach(() => {
  upsert.mockReset()
  eq.mockReset()
  listUpsert.mockReset()
  listDelete.mockReset()
  rpc.mockReset()
  existing = null
  listed = []
  repositories = []
})

describe('connectWorkspaceInstallation', () => {
  it('writes only this account’s row of the given workspace', async () => {
    repositories = [repo(10)]
    await connect(1)
    expect(eq).toHaveBeenCalledWith('workspace_id', 'ws-b')
    expect(eq).toHaveBeenCalledWith('installation_id', 1)
    expect(upsert).toHaveBeenCalledTimes(1)
    expect(saved()).toMatchObject({ workspace_id: 'ws-b', installation_id: 1 })
    expect(upsert.mock.calls[0][1]).toEqual({
      onConflict: 'workspace_id,installation_id',
    })
  })

  it('picks a single granted repository automatically', async () => {
    repositories = [repo(10)]
    await connect()
    expect(saved()).toMatchObject({
      repository_id: 10,
      status: 'connected',
      account_login: 'acme',
    })
  })

  it('asks for a repository when several are granted', async () => {
    repositories = [repo(10), repo(11)]
    await connect()
    expect(saved()).toMatchObject({
      repository_id: null,
      status: 'repository_required',
    })
  })

  it('asks for a repository when none is granted', async () => {
    await connect()
    expect(saved()).toMatchObject({ status: 'repository_required' })
  })

  it('keeps the chosen repository when the same account reconnects', async () => {
    repositories = [repo(10), repo(11)]
    existing = { installation_id: 1, repository_id: 11 }
    await connect(1)
    expect(saved()).toMatchObject({ repository_id: 11, status: 'connected' })
  })

  it('does not keep a repository the account can no longer see', async () => {
    repositories = [repo(10), repo(12)]
    existing = { installation_id: 1, repository_id: 11 }
    await connect(1)
    expect(saved()).toMatchObject({ status: 'repository_required' })
  })
})

describe('connectWorkspaceInstallation: the repository list', () => {
  it('adds the single granted repository to an empty list, for this account', async () => {
    repositories = [repo(10)]
    await connect(1)
    expect(listUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        workspace_id: 'ws-b',
        installation_id: 1,
        repository_id: 10,
      }),
    )
    expect(rpc).toHaveBeenCalledWith('sync_github_connection_repositories', {
      p_workspace_id: 'ws-b',
      p_installation_id: 1,
    })
  })

  it('keeps every repository this account still covers', async () => {
    repositories = [repo(10), repo(11)]
    existing = { installation_id: 1, repository_id: 10 }
    listed = [
      { repository_id: 10 },
      { repository_id: 11 },
      { repository_id: 12 },
    ]
    await connect(1)
    expect(listDelete).toHaveBeenCalledWith([12])
    expect(listUpsert).not.toHaveBeenCalled()
  })

  it('leaves the repositories of other linked accounts alone', async () => {
    // Account 2's repositories are not in this account's list, so they are
    // never read as stale for account 1 -- only account 1's own rows are.
    repositories = [repo(10)]
    existing = { installation_id: 1, repository_id: 10 }
    listed = [{ repository_id: 10 }]
    await connect(1)
    expect(eq).toHaveBeenCalledWith('installation_id', 1)
    expect(listDelete).not.toHaveBeenCalled()
    expect(listUpsert).not.toHaveBeenCalled()
  })

  it('drops this account’s repositories it no longer grants', async () => {
    repositories = [repo(10), repo(11)]
    existing = { installation_id: 1, repository_id: 10 }
    listed = [
      { repository_id: 10 },
      { repository_id: 11 },
      { repository_id: 13 },
    ]
    await connect(1)
    expect(listDelete).toHaveBeenCalledWith([13])
    // Several granted and two kept: the owner chooses, nothing is added.
    expect(listUpsert).not.toHaveBeenCalled()
  })
})
