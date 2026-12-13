import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { describe, expect, it, beforeEach, afterEach, mock, spyOn } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, screen, fireEvent, cleanup, waitFor } = await import('@testing-library/react')

import { useAppStore } from '../src/app/store'
import { workspaceAPI } from '../src/features/preview/api/workspace'
import { DesktopWorkspace } from '../src/features/preview/components/DesktopWorkspace'
import { previewUrlForPort } from '../src/features/preview/hooks/usePreviewPorts'
import { toScreenFrame } from '../src/features/preview/lib/screenFeed'
import { sessionAPI } from '../src/features/sessions/api/session'

const spies: Array<{ mockRestore: () => void }> = []

describe('Computer tab (CV-B, CP1-CP6)', () => {
    beforeEach(() => {
        useAppStore.setState({ desktopViewport: null, previewPorts: null })
        spies.push(
            spyOn(sessionAPI, 'getSessionDesktopViewport').mockResolvedValue(null),
            spyOn(sessionAPI, 'getSessionPreviewPort').mockResolvedValue({
                port: null,
                ports: [],
                previewUrl: null,
            })
        )
    })

    afterEach(() => {
        cleanup()
        spies.splice(0).forEach((spy) => spy.mockRestore())
    })

    it('CP1 / SB1-C: nothing open shows the browser drawing and one title, no bar', () => {
        render(<DesktopWorkspace />)

        expect(screen.getByTestId('desktop-empty-placeholder')).toBeDefined()
        expect(screen.getByText('Nothing open yet')).toBeDefined()
        expect(screen.queryByText('Off')).toBeNull()
        expect(screen.queryByTestId('sub-bar-dot')).toBeNull()
        expect(screen.queryByTestId('desktop-address-bar')).toBeNull()
    })

    it('CP2: a starting computer says so', () => {
        render(<DesktopWorkspace machineStatus="starting" />)
        expect(screen.getByTestId('desktop-starting')).toBeDefined()
        expect(screen.getByText('Starting the computer…')).toBeDefined()
        // SB1-C: said once, by the screen
        expect(screen.queryByTestId('sub-bar-dot')).toBeNull()
    })

    it('the last picture of the agent, its page and title when the screen is not live', () => {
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

        // CP3-B: the page title is in the bar, not on the picture
        expect(screen.getByText('Last picture · Settings Page')).toBeDefined()
        expect(screen.getByTestId('desktop-address-bar').textContent).toContain(
            'http://localhost:3000/settings'
        )
        const img = screen.getByTestId('desktop-screenshot-image') as HTMLImageElement
        expect(img.src).toBe('data:image/png;base64,mockPngBase64Payload')
        expect(screen.queryByText('Settings Page')).toBeNull()
    })

    it('CP5: paused shows the drawing, the dimmed picture and Resume', () => {
        useAppStore.setState({
            desktopViewport: {
                url: 'http://localhost:3000',
                screenshot: 'data:image/png;base64,abc',
                timestamp: Date.now() - 12 * 60_000,
            },
        })
        const onResume = mock(() => {})
        render(<DesktopWorkspace machineStatus="paused" onResume={onResume} />)

        // SB1-C: no bar; CP1-A: the dimmed picture stays under the drawing
        expect(screen.queryByText('Paused')).toBeNull()
        expect(screen.getByText('The computer is paused')).toBeDefined()
        expect(screen.queryByTestId('sub-bar-dot')).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
        expect(onResume).toHaveBeenCalledTimes(1)
    })

    it('CP6: a quiet errors drawer; "Ask the agent to fix" puts the errors in the prompt', () => {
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

        render(<DesktopWorkspace onAskAgent={onAskAgent} />)

        const errorBtn = screen.getByRole('button', { name: '2 errors' })
        expect(screen.queryByTestId('desktop-diagnostics-drawer')).toBeNull()
        fireEvent.click(errorBtn)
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
    })

    it('CP4: the app preview when it runs and the agent has no picture', () => {
        render(<DesktopWorkspace previewUrl="http://localhost:5173" />)

        expect(screen.getByText('Preview')).toBeDefined()
        expect(screen.getByTestId('desktop-address-bar').textContent).toContain(
            'http://localhost:5173'
        )
        const iframe = screen.getByTestId('desktop-preview-iframe') as HTMLIFrameElement
        expect(iframe.src).toContain('http://localhost:5173')
    })

    it('B1 / CT6-C: the ports are read on mount; Desktop | App :3000 switches between the two', async () => {
        spies.splice(0).forEach((spy) => spy.mockRestore())
        spies.push(
            spyOn(sessionAPI, 'getSessionDesktopViewport').mockResolvedValue(null),
            spyOn(sessionAPI, 'getSessionPreviewPort').mockResolvedValue({
                port: 3000,
                ports: [3000],
                previewUrl: 'https://api.example.com/api/v1/sessions/s1/preview/3000',
            }),
            spyOn(workspaceAPI, 'getBrowserSteps').mockResolvedValue([])
        )
        useAppStore.setState({
            desktopViewport: {
                url: 'http://localhost:3000/login',
                screenshot: 'data:image/png;base64,x',
            },
        })

        render(<DesktopWorkspace sessionId="s1" />)

        await waitFor(() => expect(screen.getByTestId('computer-view-switch')).toBeDefined())
        // the agent's picture first
        expect(screen.getByTestId('desktop-screenshot-image')).toBeDefined()
        fireEvent.click(screen.getByRole('button', { name: 'App :3000' }))
        const iframe = screen.getByTestId('desktop-preview-iframe') as HTMLIFrameElement
        expect(iframe.src).toBe('https://api.example.com/api/v1/sessions/s1/preview/3000')
        fireEvent.click(screen.getByRole('button', { name: 'Desktop' }))
        expect(screen.getByTestId('desktop-screenshot-image')).toBeDefined()
    })

    it("the strip of the agent's steps: a step shows its picture, again goes back", async () => {
        spies.push(
            spyOn(workspaceAPI, 'getBrowserSteps').mockResolvedValue([
                { id: 'a', action: 'navigate', label: 'Opened /login', url: '', title: '', at: 1 },
                { id: 'b', action: 'click', label: 'Clicked Sign in', url: '', title: '', at: 2 },
            ]),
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
        expect((screen.getByTestId('desktop-screenshot-image') as HTMLImageElement).src).toBe(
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
