import React from 'react'

import { OfficeCanvas } from '../OfficeCanvas'

import type { CrewRole } from '../../office/crewArt'

/**
 * the live office filling the picture. a phone is too narrow for all the rooms, so there the camera
 * starts on the desks and slowly looks around (PH1-b)
 */
export const OfficePicture: React.FC<{
    isPhone: boolean
    follow: CrewRole | null
    onPick: (role: CrewRole) => void
}> = ({ isPhone, follow, onPick }) => (
    <OfficeCanvas tour={isPhone} follow={follow} onPick={onPick} className="h-full w-full" />
)

/** the dim office behind the pictures made of tables, so every screen is in the same room */
export const OfficeBackdrop: React.FC = () => (
    <div className="pointer-events-none absolute inset-0 opacity-[0.18]">
        <OfficeCanvas still className="h-full w-full" />
    </div>
)
