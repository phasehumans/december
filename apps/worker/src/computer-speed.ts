/**
 * The switches of the computer tool that are tried against measured runs (the screen
 * benchmark, apps/worker/scripts/screen-bench.md). The defaults are how the tool works with no switch set.
 */
import { JPEG_QUALITY } from './computer-script'

import type { ScreenshotTool } from './computer-script'

export type ComputerSpeed = {
    /** still: the picture is taken when the screen stops changing. fixed: after the whole wait */
    settle: 'still' | 'fixed'
    /** the JPEG quality of the picture */
    quality: number
    /** the program that takes the picture; a computer without it uses `import` */
    screenshotTool: ScreenshotTool
    /** the tool takes several actions in one call */
    batch: boolean
}

export const DEFAULT_COMPUTER_SPEED: ComputerSpeed = {
    settle: 'still',
    quality: JPEG_QUALITY,
    screenshotTool: 'import',
    batch: true,
}

export const QUALITY_MIN = 30
export const QUALITY_MAX = 95

const SCREENSHOT_TOOLS: ScreenshotTool[] = ['import', 'ffmpeg', 'maim', 'scrot']

export const isScreenshotTool = (value: unknown): value is ScreenshotTool =>
    SCREENSHOT_TOOLS.includes(value as ScreenshotTool)

export const isQuality = (value: unknown): value is number =>
    Number.isInteger(value) && (value as number) >= QUALITY_MIN && (value as number) <= QUALITY_MAX

/**
 * The switches from the worker's environment: COMPUTER_SETTLE (still or fixed),
 * COMPUTER_JPEG_QUALITY (30 to 95) and COMPUTER_SCREENSHOT_TOOL (import, ffmpeg, maim or
 * scrot). A value that is not one of these is not used.
 */
export const readComputerSpeed = (
    env: Record<string, string | undefined> = process.env
): ComputerSpeed => {
    const settle = env.COMPUTER_SETTLE?.trim()
    const quality = Number(env.COMPUTER_JPEG_QUALITY?.trim() || NaN)
    const tool = env.COMPUTER_SCREENSHOT_TOOL?.trim()
    return {
        ...DEFAULT_COMPUTER_SPEED,
        ...(settle === 'fixed' || settle === 'still' ? { settle } : {}),
        ...(isQuality(quality) ? { quality } : {}),
        ...(isScreenshotTool(tool) ? { screenshotTool: tool } : {}),
    }
}
