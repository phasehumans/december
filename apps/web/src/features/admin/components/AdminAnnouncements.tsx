import { useQuery, useQueryClient } from '@tanstack/react-query'
import React from 'react'

import {
    adminAPI,
    type AdminAnnouncement,
    type AdminAnnouncementStatus,
    type AnnouncementFields,
} from '../api/admin'

import {
    AdminButton,
    AdminDialog,
    AdminList,
    AdminRow,
    AdminSection,
    AdminSkeleton,
    ErrorLine,
    Muted,
    Tag,
    adminInputClass,
    shortDate,
    useAdminAction,
} from './AdminUi'

import { AnnouncementCard } from '@/features/announcements/components/AnnouncementCard'
import { usePictureUrl } from '@/features/announcements/hooks/usePictureUrl'
import { ANNOUNCEMENT_PICTURE_SIZE, isCliInstallAction } from '@/features/announcements/lib/rules'
import { CLI_INSTALL_COMMAND } from '@/shared/lib/cliInstallCommand'
import { cn } from '@/shared/lib/utils'

const LIST_KEY = ['admin', 'announcements']

const STATUS: Record<AdminAnnouncementStatus, { label: string; tone: 'ok' | 'warn' | 'plain' }> = {
    live: { label: 'Live', tone: 'ok' },
    scheduled: { label: 'Scheduled', tone: 'warn' },
    draft: { label: 'Draft', tone: 'plain' },
    ended: { label: 'Ended', tone: 'plain' },
}

const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/webp']
const PICTURE_MAX_BYTES = 2 * 1024 * 1024

// <input type="datetime-local"> works in local time without a zone
const toLocalInput = (iso: string | null) => {
    if (!iso) return ''
    const date = new Date(iso)
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}
const fromLocalInput = (value: string) => (value ? new Date(value).toISOString() : null)

const EMPTY: AnnouncementFields = {
    title: '',
    body: '',
    actionLabel: '',
    actionUrl: '',
    priority: 10,
    startsAt: null,
    endsAt: null,
}

const Field: React.FC<{
    label: string
    hint?: string
    htmlFor: string
    children: React.ReactNode
}> = ({ label, hint, htmlFor, children }) => (
    <label htmlFor={htmlFor} className="flex flex-col gap-1">
        <span className="text-[12.5px] text-[#D6D5C9]">
            {label}
            {hint && <span className="text-[#7B7A79]"> · {hint}</span>}
        </span>
        {children}
    </label>
)

/** write or change one announcement, with the real card beside the form */
const AnnouncementEditor: React.FC<{
    existing: AdminAnnouncement | null
    onClose: () => void
}> = ({ existing, onClose }) => {
    const queryClient = useQueryClient()
    const [fields, setFields] = React.useState<AnnouncementFields>(
        existing
            ? {
                  title: existing.title,
                  body: existing.body,
                  actionLabel: existing.actionLabel,
                  actionUrl: existing.actionUrl,
                  priority: existing.priority,
                  startsAt: existing.startsAt,
                  endsAt: existing.endsAt,
              }
            : EMPTY
    )
    const [file, setFile] = React.useState<File | null>(null)
    const [dropPicture, setDropPicture] = React.useState(false)
    const [fileError, setFileError] = React.useState<string | null>(null)
    const [saving, setSaving] = React.useState(false)
    // a new card that saved but whose picture failed: Save again updates it, not a second copy
    const [createdId, setCreatedId] = React.useState<string | null>(null)
    const [error, setError] = React.useState<unknown>(null)

    const set = <K extends keyof AnnouncementFields>(key: K, value: AnnouncementFields[K]) =>
        setFields((prev) => ({ ...prev, [key]: value }))

    // the preview picture: a new file, else the saved one, else none
    const savedPath =
        existing?.pictureVersion && !dropPicture && !file
            ? `/admin/announcements/${existing.id}/picture?v=${encodeURIComponent(existing.pictureVersion)}`
            : null
    const savedUrl = usePictureUrl(savedPath)
    const [fileUrl, setFileUrl] = React.useState<string | null>(null)
    React.useEffect(() => {
        if (!file) {
            setFileUrl(null)
            return
        }
        const url = URL.createObjectURL(file)
        setFileUrl(url)
        return () => URL.revokeObjectURL(url)
    }, [file])
    const previewUrl = fileUrl ?? savedUrl ?? null

    const pickFile = (next: File | null) => {
        setFileError(null)
        if (!next) return
        if (!PICTURE_TYPES.includes(next.type)) {
            setFileError('Use a png, jpeg or webp file.')
            return
        }
        if (next.size > PICTURE_MAX_BYTES) {
            setFileError('The picture is larger than 2 MB.')
            return
        }
        setDropPicture(false)
        setFile(next)
    }

    const ready =
        fields.title.trim() &&
        fields.body.trim() &&
        fields.actionLabel.trim() &&
        fields.actionUrl.trim()

    const save = async () => {
        setSaving(true)
        setError(null)
        try {
            const clean: AnnouncementFields = {
                ...fields,
                title: fields.title.trim(),
                body: fields.body.trim(),
                actionLabel: fields.actionLabel.trim(),
                actionUrl: fields.actionUrl.trim(),
            }
            const savedId = existing?.id ?? createdId
            const { announcement } = savedId
                ? await adminAPI.updateAnnouncement(savedId, clean)
                : await adminAPI.createAnnouncement(clean)
            if (!existing) setCreatedId(announcement.id)
            if (file) await adminAPI.uploadAnnouncementPicture(announcement.id, file)
            else if (dropPicture && existing?.pictureVersion)
                await adminAPI.removeAnnouncementPicture(announcement.id)
            await queryClient.invalidateQueries({ queryKey: LIST_KEY })
            onClose()
        } catch (err) {
            setError(err)
        } finally {
            setSaving(false)
        }
    }

    return (
        <AdminDialog
            label={existing ? 'Edit announcement' : 'New announcement'}
            onClose={onClose}
            className="md:max-w-[820px]"
        >
            <div className="p-4 md:p-5 flex flex-col gap-4">
                <h2 className="text-[15px] font-medium text-white">
                    {existing ? 'Edit announcement' : 'New announcement'}
                </h2>
                <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_306px]">
                    <div className="flex flex-col gap-3 min-w-0">
                        <Field label="Title" hint="80 characters" htmlFor="ann-title">
                            <input
                                id="ann-title"
                                className={adminInputClass}
                                maxLength={80}
                                value={fields.title}
                                onChange={(e) => set('title', e.target.value)}
                            />
                        </Field>
                        <Field label="Line" hint="200 characters" htmlFor="ann-body">
                            <textarea
                                id="ann-body"
                                rows={2}
                                className={cn(adminInputClass, 'resize-none')}
                                maxLength={200}
                                value={fields.body}
                                onChange={(e) => set('body', e.target.value)}
                            />
                        </Field>
                        <div className="grid gap-3 sm:grid-cols-2">
                            <Field label="Button" hint="30 characters" htmlFor="ann-label">
                                <input
                                    id="ann-label"
                                    className={adminInputClass}
                                    maxLength={30}
                                    value={fields.actionLabel}
                                    onChange={(e) => set('actionLabel', e.target.value)}
                                />
                            </Field>
                            <Field
                                label="Link"
                                hint="/path, https:// or cli-install"
                                htmlFor="ann-url"
                            >
                                <input
                                    id="ann-url"
                                    className={adminInputClass}
                                    maxLength={500}
                                    placeholder="/settings/repositories"
                                    value={fields.actionUrl}
                                    onChange={(e) => set('actionUrl', e.target.value)}
                                />
                            </Field>
                        </div>
                        <div className="grid gap-3 sm:grid-cols-3">
                            <Field label="Priority" hint="Super Crew is 0" htmlFor="ann-priority">
                                <input
                                    id="ann-priority"
                                    type="number"
                                    min={-1000}
                                    max={1000}
                                    className={adminInputClass}
                                    value={fields.priority}
                                    onChange={(e) =>
                                        set('priority', Math.trunc(Number(e.target.value) || 0))
                                    }
                                />
                            </Field>
                            <Field label="Starts" hint="optional" htmlFor="ann-starts">
                                <input
                                    id="ann-starts"
                                    type="datetime-local"
                                    className={adminInputClass}
                                    value={toLocalInput(fields.startsAt)}
                                    onChange={(e) =>
                                        set('startsAt', fromLocalInput(e.target.value))
                                    }
                                />
                            </Field>
                            <Field label="Ends" hint="optional" htmlFor="ann-ends">
                                <input
                                    id="ann-ends"
                                    type="datetime-local"
                                    className={adminInputClass}
                                    value={toLocalInput(fields.endsAt)}
                                    onChange={(e) => set('endsAt', fromLocalInput(e.target.value))}
                                />
                            </Field>
                        </div>
                        <Field
                            label="Picture"
                            hint={`${ANNOUNCEMENT_PICTURE_SIZE.width} × ${ANNOUNCEMENT_PICTURE_SIZE.height}, png, jpeg or webp, 2 MB`}
                            htmlFor="ann-picture"
                        >
                            <div className="flex items-center gap-2 flex-wrap">
                                <input
                                    id="ann-picture"
                                    type="file"
                                    accept={PICTURE_TYPES.join(',')}
                                    className="text-[12.5px] text-[#9A9998] file:mr-2 file:px-3 file:py-1.5 file:rounded-lg file:border file:border-[#383736] file:bg-transparent file:text-[#D6D5C9] file:text-[12.5px] file:cursor-pointer"
                                    onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
                                />
                                {(file || (existing?.pictureVersion && !dropPicture)) && (
                                    <AdminButton
                                        onClick={() => {
                                            setFile(null)
                                            setDropPicture(true)
                                        }}
                                    >
                                        Remove picture
                                    </AdminButton>
                                )}
                            </div>
                        </Field>
                        {fileError && <ErrorLine error={new Error(fileError)} />}
                        <ErrorLine error={error} />
                    </div>
                    <div className="flex flex-col gap-2 min-w-0">
                        <Muted>Preview</Muted>
                        <AnnouncementCard
                            title={fields.title || 'Title'}
                            body={fields.body || 'One line under the title.'}
                            actionLabel={fields.actionLabel || 'Button'}
                            pictureUrl={previewUrl}
                            command={
                                isCliInstallAction(fields.actionUrl) ? CLI_INSTALL_COMMAND : null
                            }
                        />
                    </div>
                </div>
                <div className="flex justify-end gap-2">
                    <AdminButton onClick={onClose}>Cancel</AdminButton>
                    <AdminButton
                        tone="primary"
                        disabled={!ready || saving}
                        onClick={() => void save()}
                    >
                        {saving ? 'Saving' : 'Save'}
                    </AdminButton>
                </div>
            </div>
        </AdminDialog>
    )
}

const AnnouncementRow: React.FC<{
    announcement: AdminAnnouncement
    onEdit: () => void
    onDelete: () => void
}> = ({ announcement, onEdit, onDelete }) => {
    const publish = useAdminAction(adminAPI.publishAnnouncement, [LIST_KEY])
    const unpublish = useAdminAction(adminAPI.unpublishAnnouncement, [LIST_KEY])
    const status = STATUS[announcement.status]
    const { shown, closed, clicked } = announcement.counts
    const when = [
        announcement.startsAt && `from ${shortDate(announcement.startsAt)}`,
        announcement.endsAt && `until ${shortDate(announcement.endsAt)}`,
    ]
        .filter(Boolean)
        .join(' ')

    return (
        <AdminRow>
            <div className="flex flex-col gap-1 min-w-0 flex-1">
                <div className="flex items-center gap-2 min-w-0">
                    <span className="text-[13.5px] text-white truncate">{announcement.title}</span>
                    <Tag tone={status.tone}>{status.label}</Tag>
                </div>
                <Muted className="truncate">{announcement.body}</Muted>
                <Muted>
                    Priority {announcement.priority} · Shown {shown} · Not now {closed} · Clicked{' '}
                    {clicked}
                    {when && ` · ${when}`}
                </Muted>
                <ErrorLine error={publish.error ?? unpublish.error} />
            </div>
            <div className="flex items-center gap-2 flex-wrap">
                <AdminButton onClick={onEdit}>Edit</AdminButton>
                {announcement.publishedAt ? (
                    <AdminButton
                        disabled={unpublish.isPending}
                        onClick={() => unpublish.mutate([announcement.id])}
                    >
                        Unpublish
                    </AdminButton>
                ) : (
                    <AdminButton
                        tone="primary"
                        disabled={publish.isPending}
                        onClick={() => publish.mutate([announcement.id])}
                    >
                        Publish
                    </AdminButton>
                )}
                <AdminButton tone="danger" onClick={onDelete}>
                    Delete
                </AdminButton>
            </div>
        </AdminRow>
    )
}

/** the Announcements tab: the cards people see in the bottom right of Home */
export const AdminAnnouncements: React.FC = () => {
    const { data, isLoading, error } = useQuery({
        queryKey: LIST_KEY,
        queryFn: adminAPI.listAnnouncements,
    })
    const [editing, setEditing] = React.useState<AdminAnnouncement | 'new' | null>(null)
    const [deleting, setDeleting] = React.useState<AdminAnnouncement | null>(null)
    const remove = useAdminAction(adminAPI.deleteAnnouncement, [LIST_KEY])

    return (
        <AdminSection
            title="Announcements"
            action={
                <AdminButton tone="primary" onClick={() => setEditing('new')}>
                    New announcement
                </AdminButton>
            }
        >
            <Muted>
                One card at a time on Home, highest priority first. Each person sees it until Not
                now or the button.
            </Muted>
            <ErrorLine error={error} />
            {isLoading ? (
                <AdminSkeleton rows={3} />
            ) : (
                <AdminList empty="No announcements yet.">
                    {(data?.announcements ?? []).map((announcement) => (
                        <AnnouncementRow
                            key={announcement.id}
                            announcement={announcement}
                            onEdit={() => setEditing(announcement)}
                            onDelete={() => setDeleting(announcement)}
                        />
                    ))}
                </AdminList>
            )}

            {editing && (
                <AnnouncementEditor
                    existing={editing === 'new' ? null : editing}
                    onClose={() => setEditing(null)}
                />
            )}

            {deleting && (
                <AdminDialog
                    label="Delete announcement"
                    onClose={() => setDeleting(null)}
                    className="md:max-w-[420px]"
                >
                    <div className="p-4 md:p-5 flex flex-col gap-3">
                        <h2 className="text-[15px] font-medium text-white">
                            Delete this announcement?
                        </h2>
                        <Muted>
                            {deleting.title}. Its picture and its counts are deleted too. People who
                            have not closed it stop seeing it.
                        </Muted>
                        <ErrorLine error={remove.error} />
                        <div className="flex justify-end gap-2">
                            <AdminButton onClick={() => setDeleting(null)}>Cancel</AdminButton>
                            <AdminButton
                                tone="danger"
                                disabled={remove.isPending}
                                onClick={() =>
                                    remove.mutate([deleting.id], {
                                        onSuccess: () => setDeleting(null),
                                    })
                                }
                            >
                                Delete
                            </AdminButton>
                        </div>
                    </div>
                </AdminDialog>
            )}
        </AdminSection>
    )
}
