import React from 'react'

import type { CrewRole } from '../../office/crewArt'

// the office (its engine and the crew pictures) loads when a Super Crew screen first shows it,
// not with the app: the phone menu sheet that holds these screens is always mounted
const OfficeCanvas = React.lazy(() =>
    import('../OfficeCanvas').then((m) => ({ default: m.OfficeCanvas }))
)

/**
 * the live office filling the picture. a phone is too narrow for all the rooms, so there the camera
 * starts on the desks and slowly looks around (PH1-b). the phone picture is short, so it shows the
 * desk rows only (P1-A, review JR64XAasfwarp8fVHfzCoZ)
 */
export const OfficePicture: React.FC<{
    isPhone: boolean
    follow: CrewRole | null
    onPick: (role: CrewRole) => void
}> = ({ isPhone, follow, onPick }) => (
    <React.Suspense fallback={null}>
        <OfficeCanvas
            tour={isPhone}
            desks={isPhone}
            follow={follow}
            onPick={onPick}
            className="h-full w-full"
        />
    </React.Suspense>
)

/** the dim office behind the pictures made of tables, so every screen is in the same room */
export const OfficeBackdrop: React.FC = () => (
    <div className="pointer-events-none absolute inset-0 opacity-[0.18]">
        <React.Suspense fallback={null}>
            <OfficeCanvas still className="h-full w-full" />
        </React.Suspense>
    </div>
)
