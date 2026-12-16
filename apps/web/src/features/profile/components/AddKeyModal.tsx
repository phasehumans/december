import { ArrowUpRight, Eye, EyeOff } from 'lucide-react'
import React, { useMemo, useState } from 'react'

import type { ByokCredential } from '../api/byok'

import {
    FormError,
    ListSkeleton,
    ModalActions,
    inputClass,
} from '@/features/connections/components/ConnectionsUi'
import { useModelSelection } from '@/features/home/model-selection'
import { useByokList, useByokMutations } from '@/features/profile/hooks/useByokData'
import { useAddKeyDialog } from '@/features/profile/lib/addKeyDialog'
import { Modal } from '@/shared/components/ui/Modal'
import { ProviderLogo } from '@/shared/components/ui/ProviderLogo'
import { cn } from '@/shared/lib/utils'

interface AddKeyModalProps {
    isOpen: boolean
    onClose: () => void
    /** the provider to start at (the key step); null starts at the provider list */
    initialProvider?: string | null
    /** true: the key of the first provider is saved but refused, so the dialog replaces it */
    replacing?: boolean
    /** runs once the key is saved, before the dialog closes */
    onSaved?: (credential: ByokCredential) => void
}

const errorText = (error: unknown, fallback: string) =>
    error instanceof Error && error.message ? error.message : fallback

/**
 * Add key: pick a provider, then paste its key. December checks the key with the provider
 * before it saves it. Settings › API keys and the prompt box (the Credits | Key switch, the
 * error cards) open the same dialog.
 */
export const AddKeyModal: React.FC<AddKeyModalProps> = ({
    isOpen,
    onClose,
    initialProvider = null,
    replacing: replacingFirst = false,
    onSaved,
}) => {
    const { data, isLoading } = useByokList(isOpen)
    const { saveKey } = useByokMutations()

    const [selectedId, setSelectedId] = useState<string | null>(isOpen ? initialProvider : null)
    const [apiKey, setApiKey] = useState('')
    const [baseUrl, setBaseUrl] = useState('')
    const [protocol, setProtocol] = useState<'openai' | 'anthropic'>('openai')
    const [showKey, setShowKey] = useState(false)
    const [formError, setFormError] = useState<string | null>(null)

    // each time the dialog opens it starts clean, at the provider it was opened for
    // (or is opened again for another provider)
    const [openedFor, setOpenedFor] = useState({ isOpen, initialProvider })
    if (openedFor.isOpen !== isOpen || openedFor.initialProvider !== initialProvider) {
        setOpenedFor({ isOpen, initialProvider })
        if (isOpen) {
            setSelectedId(initialProvider)
            setApiKey('')
            setBaseUrl('')
            setProtocol('openai')
            setShowKey(false)
            setFormError(null)
        }
    }

    const providers = useMemo(() => data?.providers ?? [], [data])
    const credentials = useMemo(() => data?.credentials ?? [], [data])
    const isSaved = (id: string) => credentials.some((c) => c.provider === id)
    // a provider id the list does not know starts at the provider list
    const selectedProvider = providers.find((p) => p.id === selectedId) ?? null
    const isCustom = selectedProvider?.id === 'custom'
    const isVertex = selectedProvider?.id === 'vertex'

    const pickProvider = (id: string | null) => {
        setSelectedId(id)
        setApiKey('')
        setBaseUrl('')
        setProtocol('openai')
        setShowKey(false)
        setFormError(null)
    }

    const handleSave = async (event: React.FormEvent) => {
        event.preventDefault()
        // the modal is portaled, so stop the submit reaching a form behind it
        event.stopPropagation()
        const key = apiKey.trim()
        const url = baseUrl.trim()
        // Enter while a save runs must not send the key twice
        if (!selectedProvider || !key || (isCustom && !url) || saveKey.isPending) return
        setFormError(null)
        try {
            const { credential } = await saveKey.mutateAsync({
                provider: selectedProvider.id,
                apiKey: key,
                ...(isCustom ? { baseUrl: url, protocol } : {}),
            })
            onSaved?.(credential)
            onClose()
        } catch (err) {
            setFormError(errorText(err, 'December could not save this key. Try again.'))
        }
    }

    const replacing = selectedProvider
        ? isSaved(selectedProvider.id) ||
          (replacingFirst && selectedProvider.id === initialProvider)
        : false

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title={
                selectedProvider
                    ? `${replacing ? 'Replace' : 'Add'} ${selectedProvider.name} key`
                    : 'Add key'
            }
            description={
                selectedProvider?.keyHint ||
                'December checks the key with the provider before it saves it.'
            }
            variant="premium"
            showLogo={false}
            sheetOnPhone
        >
            {!selectedProvider ? (
                <div className="flex flex-col gap-3">
                    {isLoading ? (
                        <div aria-label="Loading providers">
                            <ListSkeleton />
                        </div>
                    ) : (
                        <div
                            aria-label="Providers"
                            className="max-h-[320px] overflow-y-auto no-scrollbar flex flex-col"
                        >
                            {providers.map((provider) => (
                                <button
                                    key={provider.id}
                                    type="button"
                                    onClick={() => pickProvider(provider.id)}
                                    className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg text-left text-[13px] text-[#D6D5C9] hover:bg-white/5 hover:text-white cursor-pointer"
                                >
                                    <span className="flex items-center gap-2.5 min-w-0">
                                        {/* the real logo in black and white, not in its brand colours */}
                                        <ProviderLogo
                                            provider={provider.id}
                                            name={provider.name}
                                            color={false}
                                            className="w-4 h-4 shrink-0"
                                        />
                                        <span className="truncate">{provider.name}</span>
                                    </span>
                                    {isSaved(provider.id) && (
                                        <span className="shrink-0 text-[12px] text-[#7B7A79]">
                                            Saved
                                        </span>
                                    )}
                                </button>
                            ))}
                        </div>
                    )}
                </div>
            ) : (
                <form onSubmit={handleSave} className="flex flex-col gap-4">
                    {isCustom && (
                        <>
                            <div className="flex flex-col gap-1.5">
                                <label
                                    htmlFor="byok-base-url-input"
                                    className="text-[12px] text-[#8F8E8D]"
                                >
                                    Base URL
                                </label>
                                <input
                                    id="byok-base-url-input"
                                    aria-label="Base URL"
                                    type="url"
                                    autoFocus
                                    autoComplete="off"
                                    autoCapitalize="off"
                                    spellCheck={false}
                                    placeholder="https://api.example.com/v1"
                                    value={baseUrl}
                                    onChange={(e) => setBaseUrl(e.target.value)}
                                    disabled={saveKey.isPending}
                                    className={cn(inputClass, 'font-mono')}
                                    required
                                />
                            </div>
                            <div className="flex flex-col gap-1.5">
                                <span className="text-[12px] text-[#8F8E8D]">API format</span>
                                <div className="inline-flex rounded-lg border border-white/10 p-0.5 w-fit">
                                    {(['openai', 'anthropic'] as const).map((fmt) => (
                                        <button
                                            key={fmt}
                                            type="button"
                                            onClick={() => setProtocol(fmt)}
                                            disabled={saveKey.isPending}
                                            className={cn(
                                                'px-3 py-1 rounded-md text-[12px] font-medium transition-colors cursor-pointer',
                                                protocol === fmt
                                                    ? 'bg-white/10 text-white'
                                                    : 'text-[#8F8E8D] hover:text-white'
                                            )}
                                        >
                                            {fmt === 'openai' ? 'OpenAI' : 'Anthropic'}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        </>
                    )}
                    <div className="flex flex-col gap-1.5">
                        {isVertex ? (
                            <textarea
                                id="byok-key-input"
                                aria-label="API key"
                                autoFocus
                                autoComplete="off"
                                autoCapitalize="off"
                                spellCheck={false}
                                maxLength={4096}
                                rows={4}
                                placeholder='{"type":"service_account","project_id":"..."}'
                                value={apiKey}
                                onChange={(e) => setApiKey(e.target.value)}
                                disabled={saveKey.isPending}
                                className={cn(inputClass, 'font-mono text-[12px] resize-y')}
                                required
                            />
                        ) : (
                            <div className="relative">
                                <input
                                    id="byok-key-input"
                                    aria-label="API key"
                                    type={showKey ? 'text' : 'password'}
                                    autoFocus={!isCustom}
                                    autoComplete="off"
                                    autoCapitalize="off"
                                    spellCheck={false}
                                    maxLength={4096}
                                    placeholder="Paste your key"
                                    value={apiKey}
                                    onChange={(e) => setApiKey(e.target.value)}
                                    disabled={saveKey.isPending}
                                    className={cn(inputClass, 'pr-10 font-mono')}
                                    required
                                />
                                <button
                                    type="button"
                                    onClick={() => setShowKey(!showKey)}
                                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#7B7A79] hover:text-[#D6D5C9] cursor-pointer"
                                    aria-label={showKey ? 'Hide key' : 'Show key'}
                                >
                                    {showKey ? (
                                        <EyeOff className="w-4 h-4" />
                                    ) : (
                                        <Eye className="w-4 h-4" />
                                    )}
                                </button>
                            </div>
                        )}
                        {selectedProvider.keyUrl && (
                            <a
                                href={selectedProvider.keyUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[12px] text-[#87B2F4] hover:underline inline-flex items-center gap-1 w-fit"
                            >
                                Get a {selectedProvider.name} key
                                <ArrowUpRight className="w-3 h-3" />
                            </a>
                        )}
                    </div>

                    <FormError>{formError}</FormError>

                    <ModalActions
                        onCancel={onClose}
                        submitLabel={replacing ? 'Replace key' : 'Add key'}
                        submitDisabled={!apiKey.trim() || (isCustom && !baseUrl.trim())}
                        isPending={saveKey.isPending}
                        leading={
                            <button
                                type="button"
                                onClick={() => pickProvider(null)}
                                disabled={saveKey.isPending}
                                className="text-[13px] text-[#8F8E8D] hover:text-white cursor-pointer disabled:opacity-50"
                            >
                                Change provider
                            </button>
                        }
                    />
                </form>
            )}
        </Modal>
    )
}

/**
 * The one copy of Add key the whole app shares (K1-A), driven by `useAddKeyDialog`. With
 * switchOnSave the prompt box moves to the new key and its default model once it saves (K2-A).
 */
export const AddKeyDialog: React.FC = () => {
    const open = useAddKeyDialog((s) => s.open)
    const provider = useAddKeyDialog((s) => s.provider)
    const replacing = useAddKeyDialog((s) => s.replacing)
    const switchOnSave = useAddKeyDialog((s) => s.switchOnSave)
    const close = useAddKeyDialog((s) => s.close)

    const handleSaved = (credential: ByokCredential) => {
        if (!switchOnSave) return
        const model = credential.defaultModel || credential.models[0]
        if (!model) return
        useModelSelection
            .getState()
            .select({ model, provider: credential.provider, source: 'OWN_KEY' })
    }

    return (
        <AddKeyModal
            isOpen={open}
            onClose={close}
            initialProvider={provider}
            replacing={replacing}
            onSaved={handleSaved}
        />
    )
}
