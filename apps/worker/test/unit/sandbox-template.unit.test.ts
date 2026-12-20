import { ENVIRONMENT_TOOL_NAMES } from '@december/agent'
import { describe, expect, it } from 'bun:test'
import { Template } from 'e2b'

import {
    decemberDevTemplate,
    NPM_TOOLS,
    PIP_TOOLS,
    TOOL_CHECK_COMMAND,
    TOOL_PACKAGES,
} from '../../sandbox-template/template'

/** the steps of the template as E2B gets them; nothing is built and no file is hashed */
const templateSteps = async (): Promise<Array<{ type: string; args: string[] }>> => {
    const json = JSON.parse(await Template.toJSON(decemberDevTemplate, false))
    return json.steps
}

describe('P4: the tools of the sandbox image', () => {
    it('installs ripgrep and jq with apt, next to the tools that were there', () => {
        expect(TOOL_PACKAGES).toContain('ripgrep')
        expect(TOOL_PACKAGES).toContain('jq')
        expect(TOOL_PACKAGES).toContain('oathtool')
    })

    it('installs bun and pnpm with npm, for every user', () => {
        expect(NPM_TOOLS.map((tool) => tool.split('@')[0])).toEqual(['bun', 'pnpm'])
        // a fixed major version: a rebuild next year gives the same tools
        for (const tool of NPM_TOOLS) expect(tool).toMatch(/^[a-z]+@\d+$/)
    })

    it('installs uv with pip, below version 1, for the plugins that start with uvx', () => {
        expect(PIP_TOOLS).toEqual(['uv<1'])
        expect(TOOL_CHECK_COMMAND).toContain('uvx --version')
    })

    it('runs the installs as root in one step, then checks that each tool starts', async () => {
        const steps = await templateSteps()
        const step = steps.find((item) => item.type === 'RUN' && item.args[0]?.includes('ripgrep'))
        expect(step).toBeDefined()
        const [command, user] = step!.args
        expect(user).toBe('root')
        expect(command).toMatch(/apt-get install -y --no-install-recommends [^&]* ripgrep jq &&/)
        expect(command).toContain(`npm install -g ${NPM_TOOLS.join(' ')} && pip install`)
        expect(command).toContain(`'uv<1' && ${TOOL_CHECK_COMMAND}`)
        // the check is after both installs, so a missing tool fails the build
        expect(command!.indexOf(TOOL_CHECK_COMMAND)).toBeGreaterThan(
            command!.indexOf('npm install -g')
        )
        expect(command!.indexOf('npm install -g')).toBeGreaterThan(
            command!.indexOf('apt-get install')
        )
    })

    it('checks every tool it adds, by the name the model is told', () => {
        for (const name of ['rg', 'jq', 'bun', 'pnpm', 'uv']) {
            expect(TOOL_CHECK_COMMAND).toContain(`${name} --version`)
            expect(ENVIRONMENT_TOOL_NAMES as readonly string[]).toContain(name)
        }
    })
})

describe('the start folder of the sandbox image', () => {
    it('makes /workspace as root and gives it to user', async () => {
        const steps = await templateSteps()
        const step = steps.find(
            (item) => item.type === 'RUN' && /\/workspace\b/.test(item.args[0]!)
        )
        expect(step).toBeDefined()
        const [command, user] = step!.args
        expect(user).toBe('root')
        const made = command!.search(/mkdir -p [^&]*\/workspace\b/)
        const given = command!.search(/chown -R user:user [^&]*\/workspace\b/)
        expect(made).toBeGreaterThanOrEqual(0)
        expect(given).toBeGreaterThan(made)
    })

    it('starts every command in /workspace, set after the folder is there', async () => {
        const steps = await templateSteps()
        const made = steps.findIndex(
            (item) => item.type === 'RUN' && /\/workspace\b/.test(item.args[0]!)
        )
        const folders = steps.flatMap((item, at) =>
            item.type === 'WORKDIR' ? [{ at, folder: item.args[0] }] : []
        )
        const last = folders[folders.length - 1]
        expect(last?.folder).toBe('/workspace')
        expect(last!.at).toBeGreaterThan(made)
    })

    it('puts nothing in /workspace: the repository is cloned into it, which needs it empty', async () => {
        const steps = await templateSteps()
        for (const step of steps.filter((item) => item.type === 'COPY')) {
            expect(step.args[1]?.startsWith('/workspace')).toBe(false)
        }
    })
})
