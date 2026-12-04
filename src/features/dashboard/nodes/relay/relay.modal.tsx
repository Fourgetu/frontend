import NiceModal, { useModal } from '@ebay/nice-modal-react'
import {
    Alert,
    Badge,
    Button,
    Card,
    Checkbox,
    Divider,
    Group,
    Modal,
    Select,
    SimpleGrid,
    Stack,
    Tabs,
    Text,
    Textarea,
    ThemeIcon
} from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
    TbAlertTriangle,
    TbArrowRight,
    TbArrowsExchange,
    TbRoute,
    TbTrash
} from 'react-icons/tb'

import { useNiceMantineModal } from '@shared/_modals/use-nice-modal'
import { queryClient } from '@shared/api'
import {
    QueryKeys,
    configProfilesQueryKeys,
    useGetConfigProfiles,
    useGetNodes
} from '@shared/api/hooks'
import { LoadingScreen } from '@shared/ui'
import { BaseOverlayHeader } from '@shared/ui/overlays/base-overlay-header'

import { relayApi } from './api/relay-api.ts'
import {
    createRelayPreview,
    executeRelayDeployment,
    extractExistingRelays,
    parseRelayUri,
    removeRelayFromConfig,
    type ExistingRelayEntry,
    type RelayDeploymentPlan,
    type RelayDeploymentResult,
    type RelayStepResult,
    type RelayTarget
} from './model'

interface RelayNodeModalProps {
    initialNodeUuid?: string
}

const statusColor: Record<RelayStepResult['status'], string> = {
    created: 'teal',
    failed: 'red',
    pending: 'blue',
    reused: 'gray',
    skipped: 'yellow',
    unconfirmed: 'orange'
}

const ResultRow = ({ label, result }: { label: string; result: RelayStepResult }) => {
    const { t } = useTranslation()
    return (
        <Card padding="sm" radius="md" withBorder>
            <Group align="flex-start" justify="space-between" wrap="nowrap">
                <Stack gap={2}>
                    <Text fw={600} size="sm">
                        {label}
                    </Text>
                    {result.message && (
                        <Text c="dimmed" size="xs">
                            {result.message}
                        </Text>
                    )}
                </Stack>
                <Badge color={statusColor[result.status]}>
                    {t(`relay.status.${result.status}`, { defaultValue: result.status })}
                </Badge>
            </Group>
        </Card>
    )
}

const ActionBadge = ({ action }: { action: 'create' | 'reuse' }) => {
    const { t } = useTranslation()
    return (
        <Badge color={action === 'create' ? 'teal' : 'gray'}>
            {t(`relay.action.${action}`, { defaultValue: action })}
        </Badge>
    )
}

export const RelayNodeModal = NiceModal.create<RelayNodeModalProps>((props) => {
    const { initialNodeUuid } = props ?? {}
    const { t } = useTranslation()
    const modal = useModal()
    const { modalProps, hide } = useNiceMantineModal({
        modal,
        onClose: () => {
            queryClient.invalidateQueries({ queryKey: QueryKeys.nodes.getAllNodes.queryKey })
            queryClient.invalidateQueries({
                queryKey: configProfilesQueryKeys.getConfigProfiles.queryKey
            })
        }
    })

    const { data: nodes, isLoading: nodesLoading } = useGetNodes()
    const { data: profilesResponse, isLoading: profilesLoading } = useGetConfigProfiles()
    const profiles = profilesResponse?.configProfiles

    const [activeTab, setActiveTab] = useState<'create' | 'existing'>('create')
    const [nodeUuid, setNodeUuid] = useState('')
    const [inboundUuid, setInboundUuid] = useState('')
    const [uri, setUri] = useState('')
    const [target, setTarget] = useState<RelayTarget>()
    const [parseError, setParseError] = useState('')
    const [replaceExisting, setReplaceExisting] = useState(false)
    const [result, setResult] = useState<RelayDeploymentResult>()
    const [isDeploying, setIsDeploying] = useState(false)
    const [removingRuleIndex, setRemovingRuleIndex] = useState<number | null>(null)
    const initializedRef = useRef(false)

    const selectedNode = nodes?.find((node) => node.uuid === nodeUuid)
    const selectedProfile = profiles?.find(
        (profile) => profile.uuid === selectedNode?.configProfile.activeConfigProfileUuid
    )
    const activeInbounds = useMemo(() => {
        const all = selectedNode?.configProfile.activeInbounds ?? []
        if (!selectedProfile) return all
        return all.filter((inbound) => inbound.profileUuid === selectedProfile.uuid)
    }, [selectedNode, selectedProfile])
    const selectedInbound = activeInbounds.find((item) => item.uuid === inboundUuid)

    const existingRelays = useMemo(
        () => (selectedProfile ? extractExistingRelays(selectedProfile.config) : []),
        [selectedProfile]
    )

    const matchingExistingRelay = useMemo(
        () =>
            selectedInbound
                ? existingRelays.find((entry) => entry.inboundTags.includes(selectedInbound.tag))
                : undefined,
        [existingRelays, selectedInbound]
    )

    useEffect(() => {
        if (initializedRef.current || !nodes || !profiles) return
        const candidate =
            (initialNodeUuid ? nodes.find((node) => node.uuid === initialNodeUuid) : undefined) ??
            (nodes.length === 1 ? nodes[0] : undefined)
        if (!candidate) return
        initializedRef.current = true
        setNodeUuid(candidate.uuid)
        const profileUuid = candidate.configProfile.activeConfigProfileUuid
        const firstInbound = candidate.configProfile.activeInbounds.find(
            (inbound) => !profileUuid || inbound.profileUuid === profileUuid
        )
        if (firstInbound) setInboundUuid(firstInbound.uuid)
    }, [initialNodeUuid, nodes, profiles])

    const selectNode = (value: string | null) => {
        const nextUuid = value ?? ''
        setNodeUuid(nextUuid)
        setResult(undefined)
        setReplaceExisting(false)
        const node = nodes?.find((item) => item.uuid === nextUuid)
        const profileUuid = node?.configProfile.activeConfigProfileUuid
        const firstInbound = node?.configProfile.activeInbounds.find(
            (inbound) => !profileUuid || inbound.profileUuid === profileUuid
        )
        setInboundUuid(firstInbound?.uuid ?? '')
    }

    const selectInbound = (value: string | null) => {
        setInboundUuid(value ?? '')
        setResult(undefined)
        setReplaceExisting(false)
    }

    const handleUriChange = (value: string) => {
        setUri(value)
        setTarget(undefined)
        setParseError('')
        setResult(undefined)
        if (!value.trim()) return
        try {
            setTarget(parseRelayUri(value))
        } catch (error) {
            setParseError(error instanceof Error ? error.message : t('relay.parse-error'))
        }
    }

    const { livePlan, previewError } = useMemo<{
        livePlan?: RelayDeploymentPlan
        previewError?: string
    }>(() => {
        if (!selectedNode || !selectedProfile || !selectedInbound || !target) return {}
        try {
            const effectiveProfile =
                replaceExisting &&
                matchingExistingRelay &&
                selectedProfile.config &&
                typeof selectedProfile.config === 'object' &&
                !Array.isArray(selectedProfile.config)
                    ? {
                          ...selectedProfile,
                          config: removeRelayFromConfig(
                              selectedProfile.config as Record<string, unknown>,
                              matchingExistingRelay.ruleIndex,
                              true
                          )
                      }
                    : selectedProfile
            const nextPlan = createRelayPreview({
                entryInboundUuid: selectedInbound.uuid,
                node: selectedNode,
                profile: effectiveProfile,
                target
            })
            return { livePlan: nextPlan }
        } catch (error) {
            return {
                previewError: error instanceof Error ? error.message : t('relay.preview-failed')
            }
        }
    }, [matchingExistingRelay, replaceExisting, selectedInbound, selectedNode, selectedProfile, t, target])

    const deploy = async () => {
        if (!livePlan || !selectedProfile) return
        setIsDeploying(true)
        try {
            if (replaceExisting && matchingExistingRelay) {
                const cleaned = removeRelayFromConfig(
                    selectedProfile.config as Record<string, unknown>,
                    matchingExistingRelay.ruleIndex,
                    true
                )
                const refreshed = await relayApi.updateProfile({
                    uuid: selectedProfile.uuid,
                    config: cleaned
                })
                const replacedPlan = createRelayPreview({
                    entryInboundUuid: livePlan.entryInbound.uuid,
                    node: livePlan.entryNode,
                    profile: refreshed,
                    target: livePlan.target
                })
                const deploymentResult = await executeRelayDeployment(replacedPlan, relayApi)
                setResult(deploymentResult)
            } else {
                const deploymentResult = await executeRelayDeployment(livePlan, relayApi)
                if (
                    deploymentResult.outcome === 'review-required' &&
                    deploymentResult.refreshedPlan
                ) {
                    notifications.show({
                        color: 'yellow',
                        title: t('relay.profile-changed'),
                        message: t('relay.review-refreshed-preview')
                    })
                    await queryClient.refetchQueries({
                        queryKey: configProfilesQueryKeys.getConfigProfiles.queryKey
                    })
                    return
                }
                setResult(deploymentResult)
            }
            await Promise.all([
                queryClient.refetchQueries({ queryKey: QueryKeys.nodes.getAllNodes.queryKey }),
                queryClient.refetchQueries({
                    queryKey: configProfilesQueryKeys.getConfigProfiles.queryKey
                })
            ])
        } catch (error) {
            notifications.show({
                color: 'red',
                title: t('relay.deploy-failed'),
                message: error instanceof Error ? error.message : t('relay.deploy-failed')
            })
        } finally {
            setIsDeploying(false)
        }
    }

    const handleRemoveRelay = async (entry: ExistingRelayEntry) => {
        if (!selectedProfile || !selectedProfile.config || typeof selectedProfile.config !== 'object') {
            return
        }
        setRemovingRuleIndex(entry.ruleIndex)
        try {
            const nextConfig = removeRelayFromConfig(
                selectedProfile.config as Record<string, unknown>,
                entry.ruleIndex,
                true
            )
            await relayApi.updateProfile({
                uuid: selectedProfile.uuid,
                config: nextConfig
            })
            notifications.show({
                color: 'teal',
                title: t('common.message.success'),
                message: t('relay.existing.removed', { outbound: entry.outboundTag })
            })
            await Promise.all([
                queryClient.refetchQueries({ queryKey: QueryKeys.nodes.getAllNodes.queryKey }),
                queryClient.refetchQueries({
                    queryKey: configProfilesQueryKeys.getConfigProfiles.queryKey
                })
            ])
        } catch (error) {
            notifications.show({
                color: 'red',
                title: t('common.message.error'),
                message: error instanceof Error ? error.message : String(error)
            })
        } finally {
            setRemovingRuleIndex(null)
        }
    }

    const startReplaceRelay = (entry: ExistingRelayEntry) => {
        const inbound = activeInbounds.find((item) => entry.inboundTags.includes(item.tag))
        if (inbound) setInboundUuid(inbound.uuid)
        setReplaceExisting(true)
        setResult(undefined)
        setActiveTab('create')
    }

    const isLoading = nodesLoading || profilesLoading

    return (
        <Modal
            {...modalProps}
            closeOnClickOutside={!isDeploying}
            closeOnEscape={!isDeploying}
            size="xl"
            title={
                <BaseOverlayHeader
                    iconColor="teal"
                    IconComponent={TbRoute}
                    iconVariant="soft"
                    title={t('relay.title')}
                />
            }
        >
            {isLoading || !nodes || !profiles ? (
                <LoadingScreen />
            ) : (
                <Stack gap="md">
                    <SimpleGrid cols={{ base: 1, sm: 2 }}>
                        <Select
                            data={nodes.map((node) => ({
                                label: `${node.name} · ${node.address} · ${
                                    node.isConnected ? t('relay.online') : t('relay.offline')
                                }`,
                                value: node.uuid
                            }))}
                            label={t('relay.node')}
                            onChange={selectNode}
                            placeholder={t('relay.select-node')}
                            searchable
                            value={nodeUuid}
                        />
                        <Select
                            data={activeInbounds.map((inbound) => ({
                                label: `${inbound.tag} · ${inbound.type} · :${inbound.port ?? '—'}`,
                                value: inbound.uuid
                            }))}
                            disabled={!selectedProfile || activeInbounds.length === 0}
                            label={t('relay.entry-inbound')}
                            onChange={selectInbound}
                            placeholder={t('relay.select-inbound')}
                            searchable
                            value={inboundUuid}
                        />
                    </SimpleGrid>

                    {selectedNode && !selectedProfile && (
                        <Alert color="yellow" icon={<TbAlertTriangle />}>
                            {t('relay.node-has-no-profile')}
                        </Alert>
                    )}

                    <Tabs
                        onChange={(value) => value && setActiveTab(value as 'create' | 'existing')}
                        value={activeTab}
                    >
                        <Tabs.List mb="md">
                            <Tabs.Tab value="create">{t('relay.tabs.configure')}</Tabs.Tab>
                            <Tabs.Tab
                                rightSection={
                                    <Badge color="teal" size="xs" variant="light">
                                        {existingRelays.length}
                                    </Badge>
                                }
                                value="existing"
                            >
                                {t('relay.tabs.existing')}
                            </Tabs.Tab>
                        </Tabs.List>

                        <Tabs.Panel value="create">
                            <Stack gap="md">
                                <Textarea
                                    autosize
                                    description={t('relay.supported-protocols')}
                                    error={parseError || undefined}
                                    label={t('relay.target-uri')}
                                    minRows={3}
                                    onChange={(event) => handleUriChange(event.currentTarget.value)}
                                    placeholder="vless://… / trojan://… / ss://… / socks://… / https://…"
                                    value={uri}
                                />

                                {matchingExistingRelay && (
                                    <Alert color="orange" icon={<TbAlertTriangle />}>
                                        <Stack gap="xs">
                                            <Text size="sm">
                                                {t('relay.existing.inbound-already-relayed', {
                                                    inbound: selectedInbound?.tag,
                                                    outbound: matchingExistingRelay.outboundTag
                                                })}
                                            </Text>
                                            <Checkbox
                                                checked={replaceExisting}
                                                label={t('relay.existing.replace-checkbox')}
                                                onChange={(event) =>
                                                    setReplaceExisting(event.currentTarget.checked)
                                                }
                                            />
                                        </Stack>
                                    </Alert>
                                )}

                                {previewError && !matchingExistingRelay && (
                                    <Alert color="red">{previewError}</Alert>
                                )}

                                {livePlan && (
                                    <Card padding="sm" radius="md" withBorder>
                                        <Stack gap="xs">
                                            <Group justify="space-between">
                                                <Text fw={600} size="sm">
                                                    {t('relay.live-chain-preview')}
                                                </Text>
                                                <Group gap="xs">
                                                    <Badge color="blue" variant="light">
                                                        {livePlan.targetSummary.protocol.toUpperCase()}
                                                    </Badge>
                                                    <ActionBadge action={livePlan.outboundAction} />
                                                </Group>
                                            </Group>
                                            <Group gap="xs" wrap="wrap">
                                                <Badge color="gray" variant="light">
                                                    {t('relay.chain-client')}
                                                </Badge>
                                                <TbArrowRight size={14} />
                                                <Badge color="teal" variant="light">
                                                    {livePlan.entryNode.name} ·{' '}
                                                    {livePlan.entryInbound.tag}:
                                                    {livePlan.entryInbound.port ?? '—'}
                                                </Badge>
                                                <TbArrowRight size={14} />
                                                <Badge color="indigo" variant="light">
                                                    {livePlan.targetSummary.address}:
                                                    {livePlan.targetSummary.port} (
                                                    {livePlan.targetSummary.network}/
                                                    {livePlan.targetSummary.security})
                                                </Badge>
                                            </Group>
                                            <Text c="dimmed" size="xs">
                                                {t('relay.credentials-hidden')} ·{' '}
                                                {t('relay.runtime-warning')}
                                            </Text>
                                        </Stack>
                                    </Card>
                                )}

                                {result && (
                                    <Stack gap="xs">
                                        <Divider />
                                        <Group>
                                            <ThemeIcon
                                                color={
                                                    result.outcome === 'failed' ? 'red' : 'teal'
                                                }
                                                radius="xl"
                                            >
                                                <TbRoute />
                                            </ThemeIcon>
                                            <Stack gap={0}>
                                                <Text fw={700} size="sm">
                                                    {t(`relay.outcome.${result.outcome}`)}
                                                </Text>
                                                <Text c="dimmed" size="xs">
                                                    {t('relay.manual-e2e')}
                                                </Text>
                                            </Stack>
                                        </Group>
                                        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                                            <ResultRow
                                                label={t('relay.result.outbound')}
                                                result={result.outbound}
                                            />
                                            <ResultRow
                                                label={t('relay.result.routing')}
                                                result={result.routing}
                                            />
                                            <ResultRow
                                                label={t('relay.result.profile')}
                                                result={result.configProfile}
                                            />
                                            <ResultRow
                                                label={t('relay.result.reload')}
                                                result={result.nodeReload}
                                            />
                                            <ResultRow
                                                label={t('relay.result.runtime')}
                                                result={result.nodeRuntime}
                                            />
                                            <ResultRow
                                                label={t('relay.result.connectivity')}
                                                result={result.connectivity}
                                            />
                                        </SimpleGrid>
                                    </Stack>
                                )}

                                <Group justify="flex-end">
                                    <Button onClick={hide} variant="default">
                                        {t('common.action.close')}
                                    </Button>
                                    <Button
                                        disabled={!livePlan || isDeploying}
                                        loading={isDeploying}
                                        onClick={deploy}
                                    >
                                        {replaceExisting
                                            ? t('relay.existing.replace-submit')
                                            : t('relay.confirm')}
                                    </Button>
                                </Group>
                            </Stack>
                        </Tabs.Panel>

                        <Tabs.Panel value="existing">
                            <Stack gap="sm">
                                {existingRelays.length === 0 ? (
                                    <Alert color="gray">{t('relay.existing.empty')}</Alert>
                                ) : (
                                    existingRelays.map((entry) => (
                                        <Card
                                            key={`${entry.ruleIndex}-${entry.outboundTag}`}
                                            padding="sm"
                                            radius="md"
                                            withBorder
                                        >
                                            <Group justify="space-between" wrap="wrap">
                                                <Stack gap={4}>
                                                    <Group gap="xs" wrap="wrap">
                                                        {entry.inboundTags.map((tag) => (
                                                            <Badge
                                                                color="teal"
                                                                key={tag}
                                                                variant="light"
                                                            >
                                                                {tag}
                                                            </Badge>
                                                        ))}
                                                        <TbArrowRight size={14} />
                                                        <Badge color="indigo" variant="light">
                                                            {entry.outboundTag}
                                                        </Badge>
                                                        {entry.protocol && (
                                                            <Badge color="gray" variant="outline">
                                                                {entry.protocol.toUpperCase()}
                                                            </Badge>
                                                        )}
                                                    </Group>
                                                    {entry.address && (
                                                        <Text c="dimmed" ff="monospace" size="xs">
                                                            {entry.address}
                                                            {entry.port ? `:${entry.port}` : ''}
                                                        </Text>
                                                    )}
                                                </Stack>
                                                <Group gap="xs">
                                                    <Button
                                                        leftSection={<TbArrowsExchange size={15} />}
                                                        onClick={() => startReplaceRelay(entry)}
                                                        size="xs"
                                                        variant="light"
                                                    >
                                                        {t('relay.existing.replace')}
                                                    </Button>
                                                    <Button
                                                        color="red"
                                                        leftSection={<TbTrash size={15} />}
                                                        loading={
                                                            removingRuleIndex === entry.ruleIndex
                                                        }
                                                        onClick={() => void handleRemoveRelay(entry)}
                                                        size="xs"
                                                        variant="subtle"
                                                    >
                                                        {t('relay.existing.remove')}
                                                    </Button>
                                                </Group>
                                            </Group>
                                        </Card>
                                    ))
                                )}
                                <Group justify="flex-end">
                                    <Button onClick={hide} variant="default">
                                        {t('common.action.close')}
                                    </Button>
                                </Group>
                            </Stack>
                        </Tabs.Panel>
                    </Tabs>
                </Stack>
            )}
        </Modal>
    )
})
