import React from 'react'

import { announcementsAPI } from '../api/announcements'

/**
 * A picture behind the sign-in as a blob URL. undefined while it loads, null when there is none
 * or it failed (the card then shows without it).
 */
export const usePictureUrl = (path: string | null) => {
    const [url, setUrl] = React.useState<string | null | undefined>(path ? undefined : null)

    React.useEffect(() => {
        if (!path) {
            setUrl(null)
            return
        }
        let cancelled = false
        let created: string | null = null
        setUrl(undefined)
        announcementsAPI
            .fetchPicture(path)
            .then((next) => {
                created = next
                if (cancelled) URL.revokeObjectURL(next)
                else setUrl(next)
            })
            .catch((error: unknown) => {
                console.warn('[announcement] picture failed', error)
                if (!cancelled) setUrl(null)
            })
        return () => {
            cancelled = true
            if (created) URL.revokeObjectURL(created)
        }
    }, [path])

    return url
}
