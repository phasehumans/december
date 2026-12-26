import { useQuery } from '@tanstack/react-query'
import React from 'react'

import { WorkspaceEmptyState, WorkspaceLoadingLines } from '../WorkspaceEmptyState'

import type { SessionArtifactView } from '@/features/preview/api/artifacts'

import { ReplyMarkdown } from '@/features/chat/components/ReplyMarkdown'
import { artifactContentKey, artifactsAPI } from '@/features/preview/api/artifacts'
import {
    artifactViewer,
    CSV_MAX_ROWS,
    formatArtifactSize,
    parseCsv,
    TEXT_MAX_CHARS,
    videoTypeOf,
    withArtifactCsp,
} from '@/features/preview/lib/artifacts'
import { listActionButtonClass } from '@/features/sessions/components/ListParts'
import { cn } from '@/shared/lib/utils'

/** the bytes of one artifact, read once and kept while the tab is open */
export const useArtifactContent = (sessionId: string | undefined, artifactId: string) =>
    useQuery({
        queryKey: artifactContentKey(sessionId ?? '', artifactId),
        queryFn: () => artifactsAPI.contentBlob(sessionId!, artifactId),
        enabled: Boolean(sessionId),
        // an artifact never changes: read it again only after it left the cache
        staleTime: Infinity,
        gcTime: 5 * 60_000,
        retry: 1,
    })

// types a blob link may carry: a link of html or svg opened in its own browser tab would run
// its scripts on the app's origin
const BLOB_TYPES = new Set([
    'image/png',
    'image/jpeg',
    'image/gif',
    'image/webp',
    'application/pdf',
])

const safeBlobType = (contentType: string, fallback: string) => {
    const type = contentType.toLowerCase().split(';')[0]!.trim()
    return BLOB_TYPES.has(type) ? type : fallback
}

/** a blob: link of the bytes with a safe type, let go when the view leaves */
export const useBlobUrl = (blob: Blob | undefined, type: string): string | null => {
    const [url, setUrl] = React.useState<string | null>(null)
    React.useEffect(() => {
        if (!blob) {
            setUrl(null)
            return
        }
        const next = URL.createObjectURL(new Blob([blob], { type }))
        setUrl(next)
        return () => URL.revokeObjectURL(next)
    }, [blob, type])
    return url
}

/**
 * an svg as a data: link for an <img>: never markup in the page, and unlike a blob: link a
 * data: link opened on its own does not run on the app's origin
 */
export const useSvgDataUrl = (blob: Blob | undefined): string | null => {
    const [url, setUrl] = React.useState<string | null>(null)
    React.useEffect(() => {
        if (!blob) {
            setUrl(null)
            return
        }
        let current = true
        const reader = new FileReader()
        reader.onload = () => {
            if (current && typeof reader.result === 'string') setUrl(reader.result)
        }
        reader.onerror = () => {
            if (current) setUrl(null)
        }
        reader.readAsDataURL(new Blob([blob], { type: 'image/svg+xml' }))
        return () => {
            current = false
        }
    }, [blob])
    return url
}

/** the picture link of an image or svg artifact (rows and the image view) */
export const useArtifactPictureUrl = (
    artifact: SessionArtifactView,
    blob: Blob | undefined
): string | null => {
    const viewer = artifactViewer(artifact)
    const blobUrl = useBlobUrl(
        viewer === 'image' ? blob : undefined,
        safeBlobType(artifact.contentType, 'image/png')
    )
    const svgUrl = useSvgDataUrl(viewer === 'svg' ? blob : undefined)
    return viewer === 'svg' ? svgUrl : blobUrl
}

const useBlobText = (blob: Blob | undefined): string | null => {
    const [text, setText] = React.useState<string | null>(null)
    React.useEffect(() => {
        if (!blob) {
            setText(null)
            return
        }
        let current = true
        blob.text().then(
            (value) => {
                if (current) setText(value)
            },
            (error: unknown) => {
                console.warn('[Artifacts] could not read the file as text', error)
                if (current) setText('')
            }
        )
        return () => {
            current = false
        }
    }, [blob])
    return text
}

const centerClass =
    'flex flex-1 min-h-0 w-full flex-col items-center justify-center px-6 py-10 text-center font-sans text-[13px] text-[#8E8D8C]'

const ImageView: React.FC<{ artifact: SessionArtifactView; blob: Blob }> = ({ artifact, blob }) => {
    const url = useArtifactPictureUrl(artifact, blob)
    return (
        <div className="flex flex-1 min-h-0 items-center justify-center overflow-auto chat-scrollbar p-4">
            {url && (
                <img
                    data-testid="artifact-image"
                    src={url}
                    alt={artifact.title || artifact.name}
                    className="max-h-full max-w-full object-contain rounded-md"
                />
            )}
        </div>
    )
}

const PdfView: React.FC<{ artifact: SessionArtifactView; blob: Blob }> = ({ artifact, blob }) => {
    const url = useBlobUrl(blob, 'application/pdf')
    if (!url) return null
    return (
        <iframe
            data-testid="artifact-pdf"
            title={artifact.name}
            src={url}
            className="flex-1 min-h-0 w-full border-0 bg-white"
        />
    )
}

/** DV3-B: a screen recording plays here, from a blob link of the bytes */
const VideoView: React.FC<{ artifact: SessionArtifactView; blob: Blob }> = ({ artifact, blob }) => {
    const url = useBlobUrl(blob, videoTypeOf(artifact))
    return (
        <div className="flex flex-1 min-h-0 items-center justify-center overflow-hidden bg-black p-2">
            {url && (
                <video
                    data-testid="artifact-video"
                    src={url}
                    controls
                    playsInline
                    preload="metadata"
                    aria-label={artifact.title || artifact.name}
                    className="max-h-full max-w-full"
                />
            )}
        </div>
    )
}

const LongTextNote: React.FC<{ show: boolean }> = ({ show }) =>
    show ? (
        <div className="px-4 pt-3 font-sans text-[12px] text-[#8E8D8C]">
            Only the start of the file is shown
        </div>
    ) : null

const TextView: React.FC<{ artifact: SessionArtifactView; text: string }> = ({
    artifact,
    text,
}) => {
    const viewer = artifactViewer(artifact)
    const isLong = text.length > TEXT_MAX_CHARS
    const shown = isLong ? text.slice(0, TEXT_MAX_CHARS) : text

    if (viewer === 'html') {
        // ONE2-B: scripts run, in an opaque origin (never allow-same-origin): the page cannot
        // read the app, its cookies or its storage. The CSP meta stops calls out and forms
        return (
            <iframe
                data-testid="artifact-html"
                title={artifact.name}
                sandbox="allow-scripts"
                srcDoc={withArtifactCsp(text)}
                referrerPolicy="no-referrer"
                className="flex-1 min-h-0 w-full border-0 bg-white"
            />
        )
    }

    if (viewer === 'markdown') {
        return (
            <div className="flex-1 min-h-0 overflow-auto chat-scrollbar">
                <LongTextNote show={isLong} />
                <div className="mx-auto max-w-[720px] px-6 py-5">
                    <ReplyMarkdown content={shown} />
                </div>
            </div>
        )
    }

    if (viewer === 'csv') {
        const rows = parseCsv(shown)
        const [head, ...body] = rows
        return (
            <div className="flex-1 min-h-0 overflow-auto chat-scrollbar">
                {rows.length >= CSV_MAX_ROWS && (
                    <div className="px-4 pt-3 font-sans text-[12px] text-[#8E8D8C]">
                        The first {CSV_MAX_ROWS} rows
                    </div>
                )}
                <table
                    data-testid="artifact-csv"
                    className="m-3 border-collapse font-sans text-[12.5px] text-[#D6D5D4]"
                >
                    {head && (
                        <thead>
                            <tr>
                                {head.map((cell, index) => (
                                    <th
                                        key={index}
                                        className="border border-[#2A2928] bg-[#1E1E1E] px-2 py-1 text-left font-medium whitespace-nowrap"
                                    >
                                        {cell}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                    )}
                    <tbody>
                        {body.map((row, rowIndex) => (
                            <tr key={rowIndex}>
                                {row.map((cell, index) => (
                                    <td
                                        key={index}
                                        className="border border-[#2A2928] px-2 py-1 align-top whitespace-pre-wrap"
                                    >
                                        {cell}
                                    </td>
                                ))}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        )
    }

    return (
        <div className="flex-1 min-h-0 overflow-auto chat-scrollbar">
            <LongTextNote show={isLong} />
            <pre
                data-testid="artifact-text"
                className="px-4 py-3 font-mono text-[12.5px] leading-[1.6] text-[#D6D5D4] whitespace-pre-wrap break-words select-text"
            >
                {shown}
            </pre>
        </div>
    )
}

const TextContent: React.FC<{ artifact: SessionArtifactView; blob: Blob }> = ({
    artifact,
    blob,
}) => {
    const text = useBlobText(blob)
    if (text === null) return null
    return <TextView artifact={artifact} text={text} />
}

/** a file the tab cannot show: its name, its size and Download */
export const DownloadOnlyView: React.FC<{
    artifact: SessionArtifactView
    onDownload: () => void
    /** review R5: the file is on its way */
    isDownloading?: boolean
}> = ({ artifact, onDownload, isDownloading = false }) => (
    <div className={centerClass}>
        <div className="max-w-full truncate text-[14px] font-medium text-[#D6D5C9]">
            {artifact.name}
        </div>
        <div className="mt-1">{formatArtifactSize(artifact.sizeBytes)}</div>
        <button
            type="button"
            onClick={onDownload}
            disabled={isDownloading}
            className={cn(
                listActionButtonClass,
                'mt-4 disabled:opacity-50 disabled:cursor-default'
            )}
        >
            {isDownloading ? 'Downloading…' : 'Download'}
        </button>
    </div>
)

/** one artifact in the tab, by its kind */
export const ArtifactViewer: React.FC<{
    sessionId?: string
    artifact: SessionArtifactView
    onDownload: () => void
    isDownloading?: boolean
}> = ({ sessionId, artifact, onDownload, isDownloading }) => {
    const viewer = artifactViewer(artifact)
    const content = useArtifactContent(viewer === 'download' ? undefined : sessionId, artifact.id)

    if (viewer === 'download') {
        return (
            <DownloadOnlyView
                artifact={artifact}
                onDownload={onDownload}
                isDownloading={isDownloading}
            />
        )
    }
    if (content.isError) {
        // review R10: the drawing, the title and the button of the other tabs
        return (
            <WorkspaceEmptyState art="loadError" title="Could not load the file">
                <button
                    type="button"
                    onClick={() => void content.refetch()}
                    className={listActionButtonClass}
                >
                    Try again
                </button>
            </WorkspaceEmptyState>
        )
    }
    // review R7: grey lines while the file loads
    if (!content.data) {
        return <WorkspaceLoadingLines label="Loading the file" testId="artifact-loading" />
    }

    switch (viewer) {
        case 'image':
        case 'svg':
            return <ImageView artifact={artifact} blob={content.data} />
        case 'pdf':
            return <PdfView artifact={artifact} blob={content.data} />
        case 'video':
            return <VideoView artifact={artifact} blob={content.data} />
        default:
            return <TextContent artifact={artifact} blob={content.data} />
    }
}
