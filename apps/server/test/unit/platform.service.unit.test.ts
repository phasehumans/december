import { describe, it, expect } from 'bun:test'

import { githubAppService } from '../../src/modules/githubapp/githubapp.service'
import { platformRepository } from '../../src/modules/platform/platform.repository'
import { platformService } from '../../src/modules/platform/platform.service'
import { AppError } from '../../src/shared/appError'

describe('Platform Service - Unit Tests', () => {
    describe('resolveRepoToken (S2)', () => {
        it('asks for a token of the user with the owner and the name of the repository', async () => {
            const original = githubAppService.getUserInstallationToken
            const asked: unknown[] = []
            githubAppService.getUserInstallationToken = (async (data: unknown) => {
                asked.push(data)
                return 'ghs_own'
            }) as any
            try {
                const token = await platformService.resolveRepoToken({
                    userId: 'u1',
                    gitProvider: 'GITHUB',
                    owner: 'acme',
                    name: 'web',
                })
                expect(token).toBe('ghs_own')
                expect(asked).toEqual([{ userId: 'u1', owner: 'acme', name: 'web' }])
            } finally {
                githubAppService.getUserInstallationToken = original
            }
        })

        it('has no session sync, repository create or unlink any more', () => {
            expect(Object.keys(platformService).sort()).toEqual([
                'getUserGithubRepos',
                'getUserGitlabRepos',
                'resolveRepoToken',
            ])
        })
    })

    describe('getUserGithubRepos', () => {
        it('should throw AppError 404 if user not found', async () => {
            const originalFind = platformRepository.findUserGithubConnection
            platformRepository.findUserGithubConnection = (async () => null) as any

            try {
                await expect(platformService.getUserGithubRepos({ userId: 'u1' })).rejects.toThrow(
                    new AppError('user not found', 404)
                )
            } finally {
                platformRepository.findUserGithubConnection = originalFind
            }
        })

        it('should throw AppError 401 if github is not connected', async () => {
            const originalFind = platformRepository.findUserGithubConnection
            platformRepository.findUserGithubConnection = (async () => ({
                githubConnected: false,
                githubToken: null,
            })) as any

            try {
                await expect(platformService.getUserGithubRepos({ userId: 'u1' })).rejects.toThrow(
                    new AppError('github is not connected', 401)
                )
            } finally {
                platformRepository.findUserGithubConnection = originalFind
            }
        })
    })
})
