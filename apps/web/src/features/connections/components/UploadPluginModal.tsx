import React from 'react'

import { pluginsAPI, type ApiPluginPreview } from '../api/plugins'
import { useConnectionsNav } from '../hooks/useConnectionsNav'
import { usePlugins } from '../hooks/usePlugins'
import { secretStateLabel, secretStateOf, usePluginSecrets } from '../hooks/usePluginSecrets'

import { FormError, ModalActions, SecondaryButton, Spinner, fieldLabelClass } from './ConnectionsUi'
import { NameRows, RUNS_COMMANDS } from './Marketplace'

import { Modal } from '@/shared/components/ui/Modal'
import { apiErrorMessage } from '@/shared/lib/apiErrorMessage'
import { cn } from '@/shared/lib/utils'

// a plugin from a .zip (#663). picking a file only reads it: the dialog shows what is in it,
// and Install (or Replace, for a plugin uploaded before) sends it again to save it

const MAX_ZIP_BYTES = 5 * 1024 * 1024

type Checked = { file: File; plugin: ApiPluginPreview; replaces: boolean }

/** "Runs node", "Hosted · mcp.linear.app" */
const serverNote = (server: ApiPluginPreview['mcpServers'][number]) =>
    server.transport === 'stdio'
        ? `Runs ${server.target.trim().split(/\s+/)[0]}`
        : `Hosted · ${server.target.replace(/^[a-z]+:\/\//, '').split(/[/?#]/)[0]}`

export const UploadPluginModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
    const { toItem } = useConnectionsNav()
    const { upload } = usePlugins()
    const { secrets, ready: secretsReady } = usePluginSecrets()
    const [checked, setChecked] = React.useState<Checked | null>(null)
    const [isChecking, setIsChecking] = React.useState(false)
    const [isPending, setIsPending] = React.useState(false)
    const [error, setError] = React.useState<string | null>(null)
    // the answer for a file that is no longer the picked one is dropped
    const latest = React.useRef(0)
    // A16: the app's outline button opens the hidden file field, the name shows beside it
    const fileInputRef = React.useRef<HTMLInputElement>(null)
    const [fileName, setFileName] = React.useState<string | null>(null)

    const pickFile = async (file: File | undefined) => {
        const turn = ++latest.current
        setFileName(file?.name ?? null)
        setChecked(null)
        setError(null)
        setIsChecking(false)
        if (!file) return
        if (file.size > MAX_ZIP_BYTES) {
            setError('The .zip is over 5 MB.')
            return
        }
        setIsChecking(true)
        try {
            const { plugin, replaces } = await pluginsAPI.checkPluginUpload(file)
            if (turn === latest.current) setChecked({ file, plugin, replaces })
        } catch (failure) {
            if (turn === latest.current) {
                setError(apiErrorMessage(failure, 'Could not read the .zip'))
            }
        } finally {
            if (turn === latest.current) setIsChecking(false)
        }
    }

    const submit = async () => {
        if (!checked || isPending) return
        setError(null)
        setIsPending(true)
        try {
            const plugin = await upload(checked.file, checked.replaces)
            onClose()
            toItem('plugins', plugin.name)
        } catch (failure) {
            setError(apiErrorMessage(failure, 'Could not install the plugin'))
        } finally {
            setIsPending(false)
        }
    }

    const plugin = checked?.plugin
    const rows = plugin
        ? [
              ...plugin.mcpServers.map((server) => ({
                  key: `mcp-${server.name}`,
                  name: server.name,
                  right: <span className="truncate">{serverNote(server)}</span>,
              })),
              ...plugin.skills.map((skill) => ({
                  key: `skill-${skill.name}`,
                  name: skill.name,
                  right: 'Skill',
              })),
          ]
        : []

    return (
        <Modal
            isOpen
            onClose={onClose}
            title="Upload plugin"
            description={RUNS_COMMANDS}
            variant="premium"
            showLogo={false}
            maxWidth="max-w-[440px]"
            sheetOnPhone
        >
            <form
                onSubmit={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    void submit()
                }}
                className="flex flex-col gap-4"
            >
                <div className="flex flex-col gap-1.5">
                    <label htmlFor="plugin-zip" className={fieldLabelClass}>
                        Plugin .zip
                    </label>
                    <input
                        ref={fileInputRef}
                        id="plugin-zip"
                        type="file"
                        accept=".zip,application/zip"
                        disabled={isPending}
                        tabIndex={-1}
                        onChange={(e) => void pickFile(e.target.files?.[0])}
                        className="sr-only"
                    />
                    <div className="flex items-center gap-2.5 min-w-0">
                        <SecondaryButton
                            disabled={isPending}
                            onClick={() => fileInputRef.current?.click()}
                        >
                            Choose file
                        </SecondaryButton>
                        {fileName && (
                            <span
                                data-testid="plugin-zip-name"
                                className="min-w-0 truncate text-[12.5px] text-[#9A9998]"
                            >
                                {fileName}
                            </span>
                        )}
                    </div>
                </div>
                {isChecking && (
                    <span
                        role="status"
                        className="flex items-center gap-2 text-[12.5px] text-[#9A9998]"
                    >
                        <Spinner />
                        Reading
                    </span>
                )}
                {plugin && (
                    <div className="flex flex-col gap-1.5">
                        <p className="text-[13px] font-medium text-[#D6D5C9] break-words">
                            {[plugin.name, plugin.version].filter(Boolean).join(' · ')}
                        </p>
                        <div className="max-h-[240px] overflow-y-auto">
                            {rows.length > 0 ? (
                                <NameRows rows={rows} />
                            ) : (
                                <p className="text-[12.5px] text-[#9A9998]">No skills or MCPs</p>
                            )}
                        </div>
                    </div>
                )}
                {plugin && plugin.env.length > 0 && (
                    <div className="flex flex-col gap-1.5">
                        <p className="text-[13px] font-medium text-[#D6D5C9]">Needs secrets</p>
                        <NameRows
                            rows={plugin.env.map((name) => {
                                const state = secretStateOf(name, secrets)
                                return {
                                    key: name,
                                    name,
                                    right: secretsReady && (
                                        <span
                                            className={cn(
                                                state.kind === 'missing' && 'text-[#E5B567]'
                                            )}
                                        >
                                            {secretStateLabel(state)}
                                        </span>
                                    ),
                                }
                            })}
                        />
                    </div>
                )}
                {checked?.replaces && (
                    <p className="text-[12.5px] text-[#E5B567]">
                        This replaces the {checked.plugin.name} you uploaded before.
                    </p>
                )}
                <FormError>{error}</FormError>
                <ModalActions
                    onCancel={onClose}
                    submitLabel={checked?.replaces ? 'Replace' : 'Install'}
                    submitDisabled={!checked}
                    isPending={isPending}
                />
            </form>
        </Modal>
    )
}
