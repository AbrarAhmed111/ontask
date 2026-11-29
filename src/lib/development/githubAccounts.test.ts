import { describe, expect, it } from 'vitest'
import {
  developmentAttention,
  summarizeGithubAccounts,
} from '@/lib/development/tracking'
import type { GithubAccount, GithubRepository } from '@/types/workspace'

// A workspace can link several GitHub accounts. The workspace summary lists
// every account's repositories, and a task is judged by the account it is
// tracked through -- not by whichever account happens to be broken.

const repo = (
  id: number,
  fullName: string,
  installationId: number,
  connectionStatus: GithubAccount['status'] = 'connected',
): GithubRepository => ({
  id,
  fullName,
  url: null,
  status: 'connected',
  installationId,
  connectionStatus,
})

const account = (
  installationId: number,
  status: GithubAccount['status'],
  repositories: GithubRepository[],
): GithubAccount => ({
  workspaceId: 'ws-1',
  installationId,
  accountLogin: `org-${installationId}`,
  repositoryId: repositories[0]?.id ?? null,
  repositoryFullName: repositories[0]?.fullName ?? null,
  repositoryUrl: null,
  repositories: repositories.map(
    ({ installationId: _i, connectionStatus: _c, ...rest }) => rest,
  ),
  status,
  updatedAt: '2026-11-29T00:00:00Z',
})

const task = { status: 'working' as const }

describe('summarizeGithubAccounts', () => {
  it('is null with no linked account', () => {
    expect(summarizeGithubAccounts([])).toBeNull()
  })

  it('lists every account’s repositories, each with its account', () => {
    const summary = summarizeGithubAccounts([
      account(7, 'connected', [repo(10, 'acme/web', 7)]),
      account(8, 'connected', [repo(11, 'globex/api', 8)]),
    ])
    expect(summary?.status).toBe('connected')
    expect(
      summary?.repositories.map(r => [r.fullName, r.installationId]),
    ).toEqual([
      ['acme/web', 7],
      ['globex/api', 8],
    ])
  })

  it('is connected while any account is, even if another is suspended', () => {
    const summary = summarizeGithubAccounts([
      account(7, 'suspended', [repo(10, 'acme/web', 7, 'suspended')]),
      account(8, 'connected', [repo(11, 'globex/api', 8)]),
    ])
    expect(summary?.status).toBe('connected')
  })
})

describe('developmentAttention with several accounts', () => {
  const summary = summarizeGithubAccounts([
    account(7, 'suspended', [repo(10, 'acme/web', 7, 'suspended')]),
    account(8, 'connected', [repo(11, 'globex/api', 8)]),
  ])

  it('flags a task tracked through a suspended account', () => {
    expect(
      developmentAttention(
        task,
        {
          trackingStatus: 'branch_detected',
          branchDeletedAt: null,
          repositoryId: 10,
          repositoryFullName: 'acme/web',
        },
        summary,
      ),
    ).toBe('repository_inaccessible')
  })

  it('leaves a task tracked through a healthy account alone', () => {
    expect(
      developmentAttention(
        task,
        {
          trackingStatus: 'branch_detected',
          branchDeletedAt: null,
          repositoryId: 11,
          repositoryFullName: 'globex/api',
        },
        summary,
      ),
    ).toBeNull()
  })
})
