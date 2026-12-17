import { useQuery } from '@tanstack/react-query'
import React from 'react'

import { sessionFilesAPI } from '@/features/preview/api/sessionFiles'
import { formatBytes } from '@/features/preview/lib/editorFiles'
import { Skeleton } from '@/shared/components/ui/Skeleton'

/** the checker ground under a picture: #1C1C1C / #191919 squares of 16 px */
const CHECKER_STYLE: React.CSSProperties = {
    backgroundColor: '#191919',
    backgroundImage:
        'linear-gradient(45deg, #1C1C1C 25%, transparent 25%, transparent 75%, #1C1C1C 75%), linear-gradient(45deg, #1C1C1C 25%, transparent 25%, transparent 75%, #1C1C1C 75%)',
    backgroundSize: '32px 32px',
    backgroundPosition: '0 0, 16px 16px',
}

/** today's state for a file the Editor can not show */
export const CannotShow: React.FC = () => (
    <div className="flex-1 min-h-0 flex items-center justify-center text-[13px] text-[#8E8D8C]">
        This file can not be shown
    </div>
)

/**
 * FL1-A: a picture of the workspace, centered on a checker ground, with "W × H · size"
 * under it. Over 5 MB, or when it can not be read: "This file can not be shown".
 */
export const ImageView: React.FC<{ sessionId?: string; path: string; enabled: boolean }> = ({
    sessionId,
    path,
    enabled,
}) => {
    const [pixels, setPixels] = React.useState<{ width: number; height: number } | null>(null)
    const [isBroken, setIsBroken] = React.useState(false)
    const pictureQuery = useQuery({
        queryKey: ['session-picture', sessionId, path],
        queryFn: () => sessionFilesAPI.getSessionPicture(sessionId as string, path),
        enabled: Boolean(sessionId && enabled),
        refetchOnWindowFocus: false,
        staleTime: 30_000,
        retry: false,
    })

    React.useEffect(() => {
        setPixels(null)
        setIsBroken(false)
    }, [path])

    if (pictureQuery.isError || isBroken) return <CannotShow />
    const picture = pictureQuery.data
    if (!picture) {
        return (
            <div className="flex-1 min-h-0 flex items-center justify-center" aria-busy="true">
                <Skeleton className="w-[160px] h-[160px] bg-white/[0.04] rounded-lg" />
            </div>
        )
    }
    return (
        <div
            data-testid="editor-image"
            className="flex-1 min-h-0 flex flex-col items-center justify-center gap-3 p-6 overflow-auto chat-scrollbar"
        >
            <div style={CHECKER_STYLE} className="max-w-full max-h-[calc(100%-32px)] flex">
                <img
                    src={`data:${picture.mime};base64,${picture.base64}`}
                    alt={path}
                    onLoad={(event) =>
                        setPixels({
                            width: event.currentTarget.naturalWidth,
                            height: event.currentTarget.naturalHeight,
                        })
                    }
                    onError={() => setIsBroken(true)}
                    className="block max-w-full max-h-full object-contain"
                />
            </div>
            <div
                data-testid="editor-image-size"
                className="text-[12px] text-[#7B7A79] tabular-nums"
            >
                {pixels ? `${pixels.width} × ${pixels.height} · ` : ''}
                {formatBytes(picture.size)}
            </div>
        </div>
    )
}
