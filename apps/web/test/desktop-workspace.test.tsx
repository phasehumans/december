import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { describe, expect, it, beforeEach, afterEach, mock, spyOn } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, screen, fireEvent, cleanup, waitFor } = await import('@testing-library/react')

import { useAppStore } from '../src/app/store'
import { browserProfileAPI } from '../src/features/preview/api/screen'
import { workspaceAPI } from '../src/features/preview/api/workspace'
import { DesktopWorkspace } from '../src/features/preview/components/DesktopWorkspace'
import { previewUrlForPort } from '../src/features/preview/hooks/usePreviewPorts'
import { toScreenFrame } from '../src/features/preview/lib/screenFeed'
import { sessionAPI } from '../src/features/sessions/api/session'

const spies: Array<{ mockRestore: () => void }> = []

const openMenu = () =>
    fireEvent.click(screen.getByRole('button', { name: 'More for the computer' }))

describe('Computer tab (CV-B, CP1-CP6, round 2 states)', () => {
    beforeEach(() => {
        useAppStore.setState({ desktopViewport: null, previewPorts: null })
        spies.push(
            spyOn(sessionAPI, 'getSessionDesktopViewport').mockResolvedValue(null),
            spyOn(sessionAPI, 'getSessionPreviewPort').mockResolvedValue({
                port: null,
                ports: [],
                previewUrl: null,
            }),
            spyOn(workspaceAPI, 'getBrowserSteps').mockResolvedValue([]),
            spyOn(browserProfileAPI, 'get').mockResolvedValue({ saved: false, savedAt: null })
        )
    })

    afterEach(() => {
        cleanup()
        spies.splice(0).forEach((spy) => spy.mockRestore())
    })

    it('G3: no machine yet says so with Start computer; BAR1: no status words, no address', () => {
        render(<DesktopWorkspace />)

        expect(screen.getByTestId('computer-none')).toBeDefined()
        expect(screen.getByText('No computer yet')).toBeDefined()
        expect(screen.getByRole('button', { name: 'Start computer' })).toBeDefined()
        expect(screen.queryByText('Nothing open yet')).toBeNull()
        expect(screen.queryByText('Off')).toBeNull()
        expect(screen.queryByTestId('sub-bar-dot')).toBeNull()
        expect(screen.queryByTestId('desktop-address-bar')).toBeNull()
    })

    it('AS1-B: a starting computer shows the start screen with words', () => {
        render(<DesktopWorkspace machineStatus="starting" />)
        expect(screen.getByTestId('desktop-starting')).toBeDefined()
        expect(screen.getByText('Starting your computer…')).toBeDefined()
        expect(screen.getByTestId('computer-wallpaper')).toBeDefined()
        // BAR1: said once, by the screen
        expect(screen.queryByTestId('sub-bar-dot')).toBeNull()
        // this tab did not start it: nothing to cancel
        expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
    })

    it('G6: a stopped computer: the last picture dimmed, Session ended and Start computer', () => {
        useAppStore.setState({
            desktopViewport: {
                url: 'http://localhost:3000/settings',
                title: 'Settings Page',
                action: 'navigate',
                screenshot: 'data:image/png;base64,mockPngBase64Payload',
                consoleErrors: [],
                networkErrors: [],
            },
        })

        render(<DesktopWorkspace />)

        expect(screen.getByTestId('computer-ended')).toBeDefined()
        expect(screen.getByText('Session ended · computer stopped')).toBeDefined()
        expect(screen.getByRole('button', { name: 'Start computer' })).toBeDefined()
        const img = screen.getByTestId('computer-cover-picture') as HTMLImageElement
        expect(img.src).toBe('data:image/png;base64,mockPngBase64Payload')
        // BAR1: no "Last picture" words and no address
        expect(screen.queryByText(/Last picture/)).toBeNull()
        expect(screen.queryByTestId('desktop-address-bar')).toBeNull()
    })

    it('CP5: paused after a page load shows the dimmed picture and Resume, which wakes it', async () => {
        useAppStore.setState({
            desktopViewport: {
                url: 'http://localhost:3000',
                screenshot: 'data:image/png;base64,abc',
                timestamp: Date.now() - 12 * 60_000,
            },
        })
        const resume = spyOn(workspaceAPI, 'resume').mockResolvedValue({
            sandboxStatus: 'STARTING',
        })
        spies.push(resume)
        render(<DesktopWorkspace sessionId="s1" machineStatus="paused" />)

        // AS3-A: a page load never wakes it by itself
        await new Promise((resolve) => setTimeout(resolve, 20))
        expect(resume).toHaveBeenCalledTimes(0)
        expect(screen.queryByText('Paused')).toBeNull()
        expect(screen.getByText('The computer is paused')).toBeDefined()
        expect(screen.queryByTestId('sub-bar-dot')).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
        await waitFor(() => expect(resume).toHaveBeenCalledTimes(1))
        expect(screen.getByText('Waking your computer…')).toBeDefined()
    })

    it('CP6 + BAR1: the errors open from ⋯; "Ask the agent to fix" puts them in the prompt', () => {
        useAppStore.setState({
            desktopViewport: {
                url: 'http://localhost:3000/app',
                action: 'get_console_errors',
                screenshot: 'data:image/png;base64,mockPngBase64Payload',
                consoleErrors: ['TypeError: Cannot read properties of undefined (reading "map")'],
                networkErrors: ['HTTP 500 POST /api/checkout'],
            },
        })
        const onAskAgent = mock((_text: string) => {})

        render(<DesktopWorkspace sessionId="s1" onAskAgent={onAskAgent} />)

        // not in the bar
        expect(screen.queryByRole('button', { name: '2 errors' })).toBeNull()
        expect(screen.queryByTestId('desktop-diagnostics-drawer')).toBeNull()
        openMenu()
        fireEvent.click(screen.getByRole('menuitem', { name: '2 errors' }))
        expect(screen.getByTestId('desktop-diagnostics-drawer')).toBeDefined()
        expect(
            screen.getByText('TypeError: Cannot read properties of undefined (reading "map")')
        ).toBeDefined()

        fireEvent.click(screen.getByRole('button', { name: 'Network 1' }))
        expect(screen.getByText('HTTP 500 POST /api/checkout')).toBeDefined()

        fireEvent.click(screen.getByRole('button', { name: 'Ask the agent to fix' }))
        expect(onAskAgent).toHaveBeenCalledTimes(1)
        const text = onAskAgent.mock.calls[0]![0]
        expect(text).toContain('http://localhost:3000/app')
        expect(text).toContain('- HTTP 500 POST /api/checkout')

        openMenu()
        fireEvent.click(screen.getByRole('menuitem', { name: 'Hide errors' }))
        expect(screen.queryByTestId('desktop-diagnostics-drawer')).toBeNull()
    })

    it('SW1-B: no app preview iframe and no Desktop | App switch, even with an app port', async () => {
        spies.push(
            spyOn(sessionAPI, 'getSessionPreviewPort').mockResolvedValue({
                port: 3000,
                ports: [3000],
                previewUrl: 'https://api.example.com/api/v1/sessions/s1/preview/3000',
            })
        )
        render(<DesktopWorkspace sessionId="s1" previewUrl="http://localhost:5173" />)

        await waitFor(() => expect(useAppStore.getState().previewPorts?.port).toBe(3000))
        expect(screen.queryByTestId('desktop-preview-iframe')).toBeNull()
        expect(screen.queryByTestId('computer-view-switch')).toBeNull()
        expect(screen.queryByText('Preview')).toBeNull()
        expect(screen.queryByRole('button', { name: 'App :3000' })).toBeNull()
    })

    it("the strip of the agent's steps: a step shows its picture, again goes back", async () => {
        ;(workspaceAPI.getBrowserSteps as any).mockResolvedValue([
            { id: 'a', action: 'navigate', label: 'Opened /login', url: '', title: '', at: 1 },
            { id: 'b', action: 'click', label: 'Clicked Sign in', url: '', title: '', at: 2 },
        ])
        spies.push(
            spyOn(workspaceAPI, 'getBrowserStepScreenshot').mockResolvedValue(
                'data:image/jpeg;base64,step-a'
            )
        )
        useAppStore.setState({
            desktopViewport: {
                url: 'http://localhost:3000',
                screenshot: 'data:image/png;base64,last',
            },
        })

        render(<DesktopWorkspace sessionId="s1" />)

        // CT3-B: folded under "2 steps"
        await waitFor(() =>
            expect(screen.getByTestId('computer-steps-button').textContent).toBe('2 steps')
        )
        fireEvent.click(screen.getByTestId('computer-steps-button'))
        await waitFor(() => expect(screen.getByText('Opened /login')).toBeDefined())
        fireEvent.click(screen.getByText('Opened /login'))
        await waitFor(() =>
            expect((screen.getByTestId('desktop-screenshot-image') as HTMLImageElement).src).toBe(
                'data:image/jpeg;base64,step-a'
            )
        )
        fireEvent.click(screen.getByText('Opened /login'))
        expect(screen.queryByTestId('desktop-screenshot-image')).toBeNull()
        expect((screen.getByTestId('computer-cover-picture') as HTMLImageElement).src).toBe(
            'data:image/png;base64,last'
        )
    })
})

describe('Computer helpers', () => {
    it('a screen frame from the socket becomes a JPEG data URL', () => {
        expect(toScreenFrame({ data: 'abc', width: 1024, height: 640, at: 5 })).toEqual({
            src: 'data:image/jpeg;base64,abc',
            width: 1024,
            height: 640,
            at: 5,
        })
        expect(toScreenFrame({ data: '' })).toBeNull()
        expect(toScreenFrame(null)).toBeNull()
    })

    it('a port link from the server link, or the preview path', () => {
        expect(
            previewUrlForPort('s1', 'https://api.example.com/api/v1/sessions/s1/preview/3000', 5173)
        ).toBe('https://api.example.com/api/v1/sessions/s1/preview/5173')
        expect(previewUrlForPort('s1', null, 8080)).toContain('/api/v1/sessions/s1/preview/8080')
    })
})
