import {
    BarChart3,
    CreditCard,
    FileText,
    KeyRound,
    LayoutDashboard,
    Lock,
    MessageSquare,
    Monitor,
    UserCircle,
    Users,
} from 'lucide-react'
import React from 'react'

import { Icons } from '@/shared/components/ui/Icons'

// the rows of the app sidebar (Sidebar.tsx) and of the menu sheet: 17px icons
export const settingsIconClass = 'w-[17px] h-[17px]'

/** the icon of each settings row: the desktop sidebar and the phone sheet use the same ones */
export const SETTINGS_ICONS = {
    account: <UserCircle className={settingsIconClass} strokeWidth={1.5} />,
    connections: <Icons.Connections className={settingsIconClass} strokeWidth={1.5} />,
    repositories: <Icons.Github className={settingsIconClass} />,
    // the same icon as Pull requests in the main sidebar
    pullRequests: <Icons.GitPullRequest className={settingsIconClass} strokeWidth={1.5} />,
    computer: <Monitor className={settingsIconClass} strokeWidth={1.5} />,
    secrets: <Lock className={settingsIconClass} strokeWidth={1.5} />,
    // the key, the same icon as "Your keys" in the model switch of the prompt box
    apiKeys: <KeyRound className={settingsIconClass} strokeWidth={1.5} />,
    billing: <CreditCard className={settingsIconClass} strokeWidth={1.5} />,
    usage: <BarChart3 className={settingsIconClass} strokeWidth={1.5} />,
    members: <Users className={settingsIconClass} strokeWidth={1.5} />,
    legal: <FileText className={settingsIconClass} strokeWidth={1.5} />,
    feedback: <MessageSquare className={settingsIconClass} strokeWidth={1.5} />,
    admin: <LayoutDashboard className={settingsIconClass} strokeWidth={1.5} />,
}
