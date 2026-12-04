import NiceModal, { useModal } from '@ebay/nice-modal-react'
import {
    DEFAULT_REALITY_TARGET_DOMAIN,
    DEFAULT_REALITY_TARGET_PORT,
    getRealityClientCompatibility,
    getRealityMinClientVersion,
    REALITY_CLIENT_COMPATIBILITY,
    REALITY_MIN_CLIENT_VERSION_COMPAT
} from '@features/dashboard/config-profiles/protocol-presets'
import {
    Accordion,
    Alert,
    Badge,
    Button,
    Card,
    Checkbox,
    Divider,
    Group,
    Modal,
    MultiSelect,
    Select,
    SegmentedControl,
    SimpleGrid,
    Stack,
    Stepper,
    Table,
    Text,
    TextInput,
    ThemeIcon
} from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
    TbAlertTriangle,
    TbArrowLeft,
    TbArrowRight,
    TbRocket,
    TbRoute,
    TbSettings
} from 'react-icons/tb'

import { showModal } from '@shared/_modals/show-modal'
import { useNiceMantineModal } from '@shared/_modals/use-nice-modal'
import { queryClient } from '@shared/api'
import {
    QueryKeys,
    configProfilesQueryKeys,
    internalSquadsQueryKeys,
    useCreatePortHoppingConfig,
    useGetConfigProfiles,
    useGetHosts,
    useGetInternalSquads,
    useGetNodes,
    useGetPanelTlsCertificate,
    useGetPortHoppingConfigs,
    useUpdateInternalSquad
} from '@shared/api/hooks'
import { LoadingScreen } from '@shared/ui'
import { BaseOverlayHeader } from '@shared/ui/overlays/base-overlay-header'

import { Ss2022MethodSelect } from '../../config-profiles/protocol-presets/ss2022-method-select'
import { quickDeployApi } from './api/quick-deploy-api.ts'
import {
    getCoreCapabilities,
    getQuickDeployCapability,
    getRecommendedQuickDeployProtocolIds,
    type ProxyCoreType,
    type QuickDeployProtocolId
} from './model/core-capabilities.ts'
import {
    AUTO_PROFILE_UUID,
    createVirtualQuickDeployProfile,
    createQuickDeploymentPlan,
    executeQuickDeployment,
    type DeploymentItemStatus,
    type DeploymentResult,
    type QuickDeploymentPlan,
    type QuickDeployHost,
    type QuickDeployNode,
    type QuickDeployParameters,
    type QuickDeployProfile
} from './model/quick-deploy.ts'

interface QuickDeployNodeModalProps {
    initialCoreType?: ProxyCoreType
    initialNodeUuid?: string
}

const DEFAULT_PARAMETERS: QuickDeployParameters = {
    coreType: 'xray',
    nodeUuid: '',
    profileUuid: '',
    presetIds: getRecommendedQuickDeployProtocolIds('xray'),
    hostAddress: '',
    createOptionalHosts: false,
    reality: {
        minClientVer: REALITY_MIN_CLIENT_VERSION_COMPAT,
        serverName: DEFAULT_REALITY_TARGET_DOMAIN,
        targetDomain: DEFAULT_REALITY_TARGET_DOMAIN,
        targetPort: DEFAULT_REALITY_TARGET_PORT
    },
    tls: {
        domain: '',
        certificateFile: '/var/lib/remnawave/configs/xray/ssl/fullchain.pem',
        keyFile: '/var/lib/remnawave/configs/xray/ssl/privkey.key',
        source: 'manual'
    },
    serverDescription: ''
}

const statusColor: Record<DeploymentItemStatus, string> = {
    success: 'teal',
    failed: 'red',
    skipped: 'gray',
    pending: 'blue',
    unconfirmed: 'yellow'
}

const StatusBadge = ({ status }: { status: DeploymentItemStatus }) => {
    const { t } = useTranslation()
    return <Badge color={statusColor[status]}>{t(`quick-deploy.status.${status}`)}</Badge>
}

const ResultRow = ({
    label,
    result
}: {
    label: string
    result: { message?: string; status: DeploymentItemStatus }
}) => (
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
            <StatusBadge status={result.status} />
        </Group>
    </Card>
)

export const QuickDeployNodeModal = NiceModal.create<QuickDeployNodeModalProps>((props) => {
    const { initialNodeUuid, initialCoreType } = props ?? {}
    const { t } = useTranslation()
    const modal = useModal()
    const { modalProps, hide } = useNiceMantineModal({
        modal,
        onClose: () => {
            queryClient.invalidateQueries({ queryKey: QueryKeys.nodes.getAllNodes.queryKey })
            queryClient.invalidateQueries({ queryKey: QueryKeys.hosts.getAllHosts.queryKey })
            queryClient.invalidateQueries({
                queryKey: configProfilesQueryKeys.getConfigProfiles.queryKey
            })
            queryClient.invalidateQueries({
                queryKey: internalSquadsQueryKeys.getInternalSquads.queryKey
            })
        }
    })

    const { data: nodes, isLoading: nodesLoading } = useGetNodes()
    const { data: profilesResponse, isLoading: profilesLoading } = useGetConfigProfiles()
    const { data: hosts, isLoading: hostsLoading } = useGetHosts()
    const { data: panelTlsCertificate } = useGetPanelTlsCertificate()
    const { data: internalSquadsResponse } = useGetInternalSquads()
    const { data: existingHoppingConfigs } = useGetPortHoppingConfigs()
    const updateInternalSquad = useUpdateInternalSquad()
    const createPortHopping = useCreatePortHoppingConfig()

    const [activeStep, setActiveStep] = useState(0)
    const [parameters, setParameters] = useState<QuickDeployParameters>(() => {
        const coreType = initialCoreType ?? 'xray'
        return {
            ...DEFAULT_PARAMETERS,
            coreType,
            presetIds: getRecommendedQuickDeployProtocolIds(coreType),
            tls: {
                ...DEFAULT_PARAMETERS.tls,
                source: coreType === 'singbox' ? 'panel' : 'manual'
            }
        }
    })
    const [selectedSquadUuids, setSelectedSquadUuids] = useState<string[]>([])
    const [createDefaultHy2Hopping, setCreateDefaultHy2Hopping] = useState(true)
    const [plan, setPlan] = useState<QuickDeploymentPlan>()
    const [result, setResult] = useState<DeploymentResult>()
    const [squadResult, setSquadResult] = useState<{
        message?: string
        status: DeploymentItemStatus
    } | null>(null)
    const [hoppingResult, setHoppingResult] = useState<{
        message?: string
        status: DeploymentItemStatus
    } | null>(null)
    const [isDeploying, setIsDeploying] = useState(false)
    const initializedNodeRef = useRef(false)

    const profiles = profilesResponse?.configProfiles
    const internalSquads = internalSquadsResponse?.internalSquads ?? []

    useEffect(() => {
        if (initializedNodeRef.current || !nodes || !profiles) return
        const targetNode =
            (initialNodeUuid ? nodes.find((node) => node.uuid === initialNodeUuid) : undefined) ??
            (nodes.length === 1 ? nodes[0] : undefined)
        if (!targetNode) return
        initializedNodeRef.current = true
        const coreType = initialCoreType ?? parameters.coreType
        const activeProfileUuid =
            coreType === 'xray'
                ? targetNode.configProfile.activeConfigProfileUuid
                : targetNode.configProfile.activeSingBoxConfigProfileUuid
        const nextProfileUuid =
            activeProfileUuid ??
            profiles.find((profile) => profile.coreType === coreType)?.uuid ??
            AUTO_PROFILE_UUID
        setParameters((current) => ({
            ...current,
            nodeUuid: targetNode.uuid,
            profileUuid: nextProfileUuid,
            hostAddress: targetNode.address
        }))
    }, [initialCoreType, initialNodeUuid, nodes, parameters.coreType, profiles])

    useEffect(() => {
        if (
            parameters.coreType === 'singbox' &&
            parameters.tls.source === 'panel' &&
            !parameters.tls.domain &&
            panelTlsCertificate?.status === 'ready' &&
            panelTlsCertificate.primaryDomain
        ) {
            setParameters((current) => ({
                ...current,
                tls: { ...current.tls, domain: panelTlsCertificate.primaryDomain! }
            }))
        }
    }, [panelTlsCertificate, parameters.coreType, parameters.tls.domain, parameters.tls.source])

    const selectedNode = nodes?.find((node) => node.uuid === parameters.nodeUuid)
    const availableProfiles = profiles?.filter(
        (profile) => profile.coreType === parameters.coreType
    )
    const selectedProfile = availableProfiles?.find(
        (profile) => profile.uuid === parameters.profileUuid
    )
    const effectiveSelectedProfile =
        selectedProfile ??
        (parameters.profileUuid === AUTO_PROFILE_UUID && selectedNode
            ? createVirtualQuickDeployProfile(parameters.coreType, selectedNode)
            : undefined)
    const currentProfileUuid = selectedNode
        ? parameters.coreType === 'xray'
            ? selectedNode.configProfile.activeConfigProfileUuid
            : selectedNode.configProfile.activeSingBoxConfigProfileUuid
        : null
    const currentProfile = profiles?.find((profile) => profile.uuid === currentProfileUuid)
    const capabilities = useMemo(
        () => getCoreCapabilities(parameters.coreType),
        [parameters.coreType]
    )
    const selectedPresets = useMemo(
        () => capabilities.filter((preset) => parameters.presetIds.includes(preset.id)),
        [capabilities, parameters.presetIds]
    )
    const needsTls = selectedPresets.some((preset) => preset.needsCertificate)
    const needsReality = selectedPresets.some((preset) => preset.security === 'Reality')
    const hasSingBoxHy2 = parameters.presetIds.includes('singbox-hysteria2')
    const hasOptionalHosts = selectedPresets.some((preset) => preset.createsHostByDefault === false)
    const needsHostAddress = selectedPresets.some(
        (preset) => preset.createsHostByDefault !== false || parameters.createOptionalHosts
    )
    const existingRealityInbounds = selectedProfile?.inbounds.filter((inbound) => {
        if (!inbound.rawInbound || typeof inbound.rawInbound !== 'object') return false
        const rawInbound = inbound.rawInbound as Record<string, unknown>
        const streamSettings = rawInbound.streamSettings
        return (
            !!streamSettings &&
            typeof streamSettings === 'object' &&
            !Array.isArray(streamSettings) &&
            (streamSettings as Record<string, unknown>).security === 'reality'
        )
    })
    const selectedExistingReality = existingRealityInbounds?.filter((inbound) =>
        parameters.presetIds.some((presetId) => inbound.tag.startsWith(`${presetId}-`))
    )
    const selectedExistingRealityWithoutVersion = selectedExistingReality?.filter((inbound) => {
        const rawInbound = inbound.rawInbound as Record<string, unknown>
        const streamSettings = rawInbound.streamSettings as Record<string, unknown>
        return !getRealityMinClientVersion(streamSettings)
    })
    const realityCompatibility = getRealityClientCompatibility(parameters.reality.minClientVer)

    const setParameter = <Key extends keyof QuickDeployParameters>(
        key: Key,
        value: QuickDeployParameters[Key]
    ) => setParameters((current) => ({ ...current, [key]: value }))

    const setRealityTargetDomain = (targetDomain: string) =>
        setParameters((current) => ({
            ...current,
            reality: {
                ...current.reality,
                targetDomain,
                ...(current.reality.serverName === current.reality.targetDomain
                    ? { serverName: targetDomain }
                    : {})
            }
        }))

    const selectNode = (nodeUuid: null | string) => {
        if (!nodeUuid || !nodes) return
        const node = nodes.find((item) => item.uuid === nodeUuid)
        if (!node) return

        const activeProfileUuid =
            parameters.coreType === 'xray'
                ? node.configProfile.activeConfigProfileUuid
                : node.configProfile.activeSingBoxConfigProfileUuid
        const nextProfileUuid =
            activeProfileUuid ??
            profiles?.find((profile) => profile.coreType === parameters.coreType)?.uuid ??
            AUTO_PROFILE_UUID
        setParameters((current) => ({
            ...current,
            nodeUuid,
            profileUuid: nextProfileUuid,
            hostAddress: node.address
        }))
        setPlan(undefined)
        setResult(undefined)
    }

    const selectCore = (coreType: ProxyCoreType) => {
        const node = nodes?.find((item) => item.uuid === parameters.nodeUuid)
        const activeProfileUuid = node
            ? coreType === 'xray'
                ? node.configProfile.activeConfigProfileUuid
                : node.configProfile.activeSingBoxConfigProfileUuid
            : null
        const nextProfileUuid =
            activeProfileUuid ??
            profiles?.find((profile) => profile.coreType === coreType)?.uuid ??
            AUTO_PROFILE_UUID
        setParameters((current) => ({
            ...current,
            coreType,
            profileUuid: nextProfileUuid,
            presetIds: getRecommendedQuickDeployProtocolIds(coreType),
            tls: {
                ...current.tls,
                source: coreType === 'singbox' ? 'panel' : 'manual'
            }
        }))
        setPlan(undefined)
        setResult(undefined)
    }

    const togglePreset = (id: QuickDeployProtocolId, checked: boolean) => {
        const preset = getQuickDeployCapability(id)
        if (preset.availability !== 'enabled') return

        setParameters((current) => ({
            ...current,
            presetIds: checked
                ? Array.from(new Set([...current.presetIds, id]))
                : current.presetIds.filter((item) => item !== id)
        }))
        setPlan(undefined)
    }

    const createPreview = () => {
        if (!selectedNode || !effectiveSelectedProfile || !profiles || !hosts) return

        try {
            const nextPlan = createQuickDeploymentPlan({
                node: selectedNode as QuickDeployNode,
                profile: effectiveSelectedProfile as QuickDeployProfile,
                allProfiles: profiles as QuickDeployProfile[],
                hosts: hosts as QuickDeployHost[],
                parameters
            })
            setPlan(nextPlan)
            setActiveStep(1)
        } catch (error) {
            notifications.show({
                color: 'red',
                title: t('quick-deploy.generation-failed'),
                message: error instanceof Error ? error.message : String(error)
            })
        }
    }

    const deploy = async () => {
        if (!plan) return
        setIsDeploying(true)
        setSquadResult(null)
        setHoppingResult(null)

        try {
            const deploymentResult = await executeQuickDeployment(plan, quickDeployApi)
            if (deploymentResult.outcome === 'review-required' && deploymentResult.refreshedPlan) {
                setPlan(deploymentResult.refreshedPlan)
                notifications.show({
                    color: 'yellow',
                    title: t('quick-deploy.profile-changed'),
                    message: t('quick-deploy.review-refreshed-preview')
                })
                return
            }

            const deployedProfileUuid =
                deploymentResult.configProfile.resourceUuid ??
                (!plan.profile.isVirtual ? plan.profile.uuid : undefined)

            if (
                deployedProfileUuid &&
                deploymentResult.outcome !== 'failed' &&
                (selectedSquadUuids.length > 0 || (hasSingBoxHy2 && createDefaultHy2Hopping))
            ) {
                try {
                    const latestProfile = await quickDeployApi.getProfile(deployedProfileUuid)
                    const deployedTags = new Set(plan.inbounds.map((item) => item.inbound.tag))
                    const deployedInbounds = latestProfile.inbounds.filter((inbound) =>
                        deployedTags.has(inbound.tag)
                    )
                    const deployedInboundUuids = deployedInbounds.map((inbound) => inbound.uuid)

                    if (selectedSquadUuids.length > 0 && deployedInboundUuids.length > 0) {
                        try {
                            let updatedCount = 0
                            for (const squadUuid of selectedSquadUuids) {
                                const squad = internalSquads.find((item) => item.uuid === squadUuid)
                                if (!squad) continue
                                const merged = Array.from(
                                    new Set([
                                        ...squad.inbounds.map((inbound) => inbound.uuid),
                                        ...deployedInboundUuids
                                    ])
                                )
                                await updateInternalSquad.mutateAsync({
                                    variables: { uuid: squad.uuid, inbounds: merged }
                                })
                                updatedCount += 1
                            }
                            setSquadResult({
                                status: 'success',
                                message: t('quick-deploy.squad-authorized-count', {
                                    count: updatedCount,
                                    inbounds: deployedInboundUuids.length
                                })
                            })
                        } catch (error) {
                            setSquadResult({
                                status: 'failed',
                                message: error instanceof Error ? error.message : String(error)
                            })
                        }
                    }

                    if (hasSingBoxHy2 && createDefaultHy2Hopping) {
                        const hy2Inbound = deployedInbounds.find(
                            (inbound) => inbound.type === 'hysteria2'
                        )
                        if (hy2Inbound) {
                            const alreadyHasPool = existingHoppingConfigs?.some(
                                (cfg) => cfg.configProfileInboundUuid === hy2Inbound.uuid
                            )
                            if (alreadyHasPool) {
                                setHoppingResult({
                                    status: 'skipped',
                                    message: t('quick-deploy.hopping-pool-exists')
                                })
                            } else {
                                try {
                                    await createPortHopping.mutateAsync({
                                        variables: {
                                            configProfileInboundUuid: hy2Inbound.uuid,
                                            poolStart: 20_000,
                                            poolEnd: 29_999,
                                            portsPerUser: 20,
                                            hopIntervalSeconds: 30,
                                            enabled: true
                                        }
                                    })
                                    setHoppingResult({
                                        status: 'success',
                                        message: t('quick-deploy.hopping-pool-created')
                                    })
                                } catch (error) {
                                    setHoppingResult({
                                        status: 'failed',
                                        message:
                                            error instanceof Error ? error.message : String(error)
                                    })
                                }
                            }
                        }
                    }
                } catch {
                    // Post-deploy helper lookup failed; core deployment result is still intact.
                }
            }

            setResult(deploymentResult)
            setActiveStep(2)
            await Promise.all([
                queryClient.refetchQueries({ queryKey: QueryKeys.nodes.getAllNodes.queryKey }),
                queryClient.refetchQueries({ queryKey: QueryKeys.hosts.getAllHosts.queryKey }),
                queryClient.refetchQueries({
                    queryKey: configProfilesQueryKeys.getConfigProfiles.queryKey
                }),
                queryClient.refetchQueries({
                    queryKey: internalSquadsQueryKeys.getInternalSquads.queryKey
                })
            ])
        } catch (error) {
            notifications.show({
                color: 'red',
                title: t('quick-deploy.deployment-failed'),
                message: error instanceof Error ? error.message : String(error)
            })
        } finally {
            setIsDeploying(false)
        }
    }

    const canPreview =
        Boolean(parameters.nodeUuid) &&
        Boolean(parameters.profileUuid) &&
        parameters.presetIds.length > 0 &&
        (!needsHostAddress || Boolean(parameters.hostAddress.trim())) &&
        (!needsTls || Boolean(parameters.tls.domain.trim()))

    const isLoading = nodesLoading || profilesLoading || hostsLoading

    return (
        <Modal
            {...modalProps}
            closeOnClickOutside={!isDeploying}
            closeOnEscape={!isDeploying}
            size="xl"
            title={
                <BaseOverlayHeader
                    iconColor="teal"
                    IconComponent={TbRocket}
                    iconVariant="soft"
                    title={t('quick-deploy.title')}
                />
            }
        >
            {isLoading || !nodes || !profiles || !hosts ? (
                <LoadingScreen />
            ) : (
                <Stack gap="md">
                    <Stepper
                        active={activeStep}
                        onStepClick={(step) => {
                            if (isDeploying || activeStep === 2) return
                            if (step === 0) setActiveStep(0)
                            if (step === 1 && plan) setActiveStep(1)
                        }}
                        size="sm"
                    >
                        <Stepper.Step label={t('quick-deploy.compact-step-setup')} />
                        <Stepper.Step label={t('quick-deploy.steps.preview')} />
                        <Stepper.Completed>{t('quick-deploy.compact-step-done')}</Stepper.Completed>
                    </Stepper>

                    {activeStep === 0 && (
                        <Stack gap="md">
                            <Card padding="sm" radius="md" withBorder>
                                <Stack gap="sm">
                                    <SimpleGrid cols={{ base: 1, sm: 2 }}>
                                        <Select
                                            data={nodes.map((node) => ({
                                                value: node.uuid,
                                                label: `${node.name} · ${node.address} · ${
                                                    node.isConnected
                                                        ? t('quick-deploy.online')
                                                        : t('quick-deploy.offline')
                                                }`
                                            }))}
                                            label={t('quick-deploy.node')}
                                            onChange={selectNode}
                                            placeholder={t('quick-deploy.select-node')}
                                            searchable
                                            value={parameters.nodeUuid}
                                        />
                                        <Select
                                            data={[
                                                ...(availableProfiles ?? []).map((profile) => ({
                                                    value: profile.uuid,
                                                    label: profile.name
                                                })),
                                                {
                                                    value: AUTO_PROFILE_UUID,
                                                    label: t('quick-deploy.auto-create-profile', {
                                                        core:
                                                            parameters.coreType === 'xray'
                                                                ? 'Xray'
                                                                : 'sing-box'
                                                    })
                                                }
                                            ]}
                                            disabled={!selectedNode}
                                            label={t('quick-deploy.config-profile')}
                                            onChange={(value) =>
                                                value && setParameter('profileUuid', value)
                                            }
                                            placeholder={t('quick-deploy.select-profile')}
                                            searchable
                                            value={parameters.profileUuid}
                                        />
                                    </SimpleGrid>

                                    <SegmentedControl
                                        data={[
                                            { value: 'xray', label: 'Xray' },
                                            { value: 'singbox', label: 'sing-box' }
                                        ]}
                                        fullWidth
                                        onChange={(value) => selectCore(value as ProxyCoreType)}
                                        value={parameters.coreType}
                                    />

                                    {selectedNode &&
                                        currentProfileUuid &&
                                        parameters.profileUuid !== currentProfileUuid && (
                                            <Alert color="yellow" icon={<TbAlertTriangle />}>
                                                {t('quick-deploy.profile-switch-warning')}
                                            </Alert>
                                        )}
                                </Stack>
                            </Card>

                            <Stack gap="xs">
                                <Group justify="space-between">
                                    <Text fw={600} size="sm">
                                        {t('quick-deploy.steps.protocols')}
                                    </Text>
                                    <Button
                                        onClick={() =>
                                            setParameter(
                                                'presetIds',
                                                getRecommendedQuickDeployProtocolIds(
                                                    parameters.coreType
                                                )
                                            )
                                        }
                                        size="xs"
                                        variant="light"
                                    >
                                        {t('quick-deploy.select-all-recommended')}
                                    </Button>
                                </Group>
                                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                                    {capabilities.map((preset) => {
                                        const enabled = preset.availability === 'enabled'
                                        const checked = parameters.presetIds.includes(preset.id)
                                        return (
                                            <Card
                                                key={preset.id}
                                                onClick={() =>
                                                    enabled && togglePreset(preset.id, !checked)
                                                }
                                                padding="sm"
                                                radius="md"
                                                style={{
                                                    cursor: enabled ? 'pointer' : 'not-allowed',
                                                    opacity: enabled ? 1 : 0.6,
                                                    borderColor: checked
                                                        ? 'var(--mantine-color-teal-5)'
                                                        : undefined,
                                                    backgroundColor: checked
                                                        ? 'rgba(45, 212, 191, 0.08)'
                                                        : undefined
                                                }}
                                                withBorder
                                            >
                                                <Group
                                                    align="flex-start"
                                                    justify="space-between"
                                                    wrap="nowrap"
                                                >
                                                    <Checkbox
                                                        checked={checked}
                                                        disabled={!enabled}
                                                        label={preset.title}
                                                        onChange={(event) => {
                                                            event.stopPropagation()
                                                            togglePreset(
                                                                preset.id,
                                                                event.currentTarget.checked
                                                            )
                                                        }}
                                                        onClick={(event) => event.stopPropagation()}
                                                    />
                                                    <Badge
                                                        color={
                                                            preset.status === 'supported'
                                                                ? 'teal'
                                                                : preset.status === 'experimental'
                                                                  ? 'yellow'
                                                                  : 'gray'
                                                        }
                                                        size="sm"
                                                    >
                                                        {enabled
                                                            ? t('quick-deploy.available')
                                                            : preset.status.toUpperCase()}
                                                    </Badge>
                                                </Group>
                                                <Text c="dimmed" mt={4} size="xs">
                                                    {preset.transport} · {preset.security}
                                                </Text>
                                            </Card>
                                        )
                                    })}
                                </SimpleGrid>
                            </Stack>

                            <Card padding="sm" radius="md" withBorder>
                                <Stack gap="sm">
                                    <SimpleGrid cols={{ base: 1, sm: 2 }}>
                                        <TextInput
                                            disabled={!needsHostAddress}
                                            label={t('quick-deploy.host-address')}
                                            onChange={(event) =>
                                                setParameter(
                                                    'hostAddress',
                                                    event.currentTarget.value
                                                )
                                            }
                                            required={needsHostAddress}
                                            value={parameters.hostAddress}
                                        />
                                        {needsTls ? (
                                            <TextInput
                                                label={t('quick-deploy.domain')}
                                                onChange={(event) =>
                                                    setParameter('tls', {
                                                        ...parameters.tls,
                                                        domain: event.currentTarget.value
                                                    })
                                                }
                                                placeholder="node.example.com"
                                                required
                                                value={parameters.tls.domain}
                                            />
                                        ) : (
                                            <TextInput
                                                label={t('quick-deploy.server-description')}
                                                maxLength={30}
                                                onChange={(event) =>
                                                    setParameter(
                                                        'serverDescription',
                                                        event.currentTarget.value
                                                    )
                                                }
                                                value={parameters.serverDescription}
                                            />
                                        )}
                                    </SimpleGrid>

                                    {internalSquads.length > 0 && (
                                        <MultiSelect
                                            clearable
                                            data={internalSquads.map((squad) => ({
                                                label: squad.name,
                                                value: squad.uuid
                                            }))}
                                            description={t('quick-deploy.authorize-squads-help')}
                                            label={t('quick-deploy.authorize-squads')}
                                            onChange={setSelectedSquadUuids}
                                            placeholder={t(
                                                'quick-deploy.authorize-squads-placeholder'
                                            )}
                                            searchable
                                            value={selectedSquadUuids}
                                        />
                                    )}

                                    {hasSingBoxHy2 && (
                                        <Checkbox
                                            checked={createDefaultHy2Hopping}
                                            description={t('quick-deploy.create-hy2-hopping-help')}
                                            label={t('quick-deploy.create-hy2-hopping')}
                                            onChange={(event) =>
                                                setCreateDefaultHy2Hopping(
                                                    event.currentTarget.checked
                                                )
                                            }
                                        />
                                    )}

                                    {parameters.presetIds.some((id) =>
                                        id.includes('shadowsocks-2022')
                                    ) && (
                                        <Ss2022MethodSelect
                                            onChange={(value) =>
                                                setParameter('ss2022Method', value)
                                            }
                                            value={parameters.ss2022Method}
                                        />
                                    )}

                                    <Accordion variant="separated">
                                        <Accordion.Item value="advanced">
                                            <Accordion.Control icon={<TbSettings size={16} />}>
                                                <Group gap="xs">
                                                    <Text fw={500} size="sm">
                                                        {t('quick-deploy.advanced-options')}
                                                    </Text>
                                                    <Text c="dimmed" size="xs">
                                                        {needsReality
                                                            ? `Reality: ${parameters.reality.serverName}`
                                                            : needsTls &&
                                                                parameters.coreType === 'singbox'
                                                              ? parameters.tls.source === 'panel'
                                                                  ? t(
                                                                        'quick-deploy.panel-certificate'
                                                                    )
                                                                  : t(
                                                                        'quick-deploy.custom-certificate'
                                                                    )
                                                              : t(
                                                                    'quick-deploy.advanced-defaults-hint'
                                                                )}
                                                    </Text>
                                                </Group>
                                            </Accordion.Control>
                                            <Accordion.Panel>
                                                <Stack gap="sm">
                                                    {needsTls && (
                                                        <TextInput
                                                            label={t(
                                                                'quick-deploy.server-description'
                                                            )}
                                                            maxLength={30}
                                                            onChange={(event) =>
                                                                setParameter(
                                                                    'serverDescription',
                                                                    event.currentTarget.value
                                                                )
                                                            }
                                                            value={parameters.serverDescription}
                                                        />
                                                    )}
                                                    {hasOptionalHosts && (
                                                        <Checkbox
                                                            checked={Boolean(
                                                                parameters.createOptionalHosts
                                                            )}
                                                            description={t(
                                                                'quick-deploy.create-optional-hosts-description'
                                                            )}
                                                            label={t(
                                                                'quick-deploy.create-optional-hosts'
                                                            )}
                                                            onChange={(event) =>
                                                                setParameter(
                                                                    'createOptionalHosts',
                                                                    event.currentTarget.checked
                                                                )
                                                            }
                                                        />
                                                    )}
                                                    {needsReality && (
                                                        <Stack gap="xs">
                                                            <Text fw={600} size="sm">
                                                                {t('quick-deploy.reality-settings')}
                                                            </Text>
                                                            <SimpleGrid cols={{ base: 1, sm: 3 }}>
                                                                <TextInput
                                                                    label={t(
                                                                        'quick-deploy.reality-target-domain'
                                                                    )}
                                                                    onChange={(event) =>
                                                                        setRealityTargetDomain(
                                                                            event.currentTarget
                                                                                .value
                                                                        )
                                                                    }
                                                                    required
                                                                    value={
                                                                        parameters.reality
                                                                            .targetDomain
                                                                    }
                                                                />
                                                                <TextInput
                                                                    inputMode="numeric"
                                                                    label={t(
                                                                        'quick-deploy.reality-target-port'
                                                                    )}
                                                                    onChange={(event) =>
                                                                        setParameter('reality', {
                                                                            ...parameters.reality,
                                                                            targetPort:
                                                                                event.currentTarget
                                                                                    .value
                                                                        })
                                                                    }
                                                                    required
                                                                    value={
                                                                        parameters.reality
                                                                            .targetPort
                                                                    }
                                                                />
                                                                <TextInput
                                                                    label={t(
                                                                        'quick-deploy.server-name'
                                                                    )}
                                                                    onChange={(event) =>
                                                                        setParameter('reality', {
                                                                            ...parameters.reality,
                                                                            serverName:
                                                                                event.currentTarget
                                                                                    .value
                                                                        })
                                                                    }
                                                                    required
                                                                    value={
                                                                        parameters.reality
                                                                            .serverName
                                                                    }
                                                                />
                                                            </SimpleGrid>
                                                            {parameters.coreType === 'xray' && (
                                                                <>
                                                                    <Select
                                                                        data={[
                                                                            {
                                                                                label: `${t('quick-deploy.compatibility-compatible')} (${REALITY_CLIENT_COMPATIBILITY.compatible})`,
                                                                                value: REALITY_CLIENT_COMPATIBILITY.compatible
                                                                            },
                                                                            {
                                                                                label: `${t('quick-deploy.compatibility-mihomo')} (${REALITY_CLIENT_COMPATIBILITY.mihomo})`,
                                                                                value: REALITY_CLIENT_COMPATIBILITY.mihomo
                                                                            },
                                                                            {
                                                                                label: `${t('quick-deploy.compatibility-xray')} (${REALITY_CLIENT_COMPATIBILITY.xray})`,
                                                                                value: REALITY_CLIENT_COMPATIBILITY.xray
                                                                            },
                                                                            {
                                                                                label: `${t('quick-deploy.compatibility-unrestricted')} (${REALITY_CLIENT_COMPATIBILITY.unrestricted})`,
                                                                                value: REALITY_CLIENT_COMPATIBILITY.unrestricted
                                                                            }
                                                                        ]}
                                                                        description={t(
                                                                            'quick-deploy.reality-compatibility-help'
                                                                        )}
                                                                        label={t(
                                                                            'quick-deploy.reality-min-client-version'
                                                                        )}
                                                                        onChange={(value) =>
                                                                            value &&
                                                                            setParameter(
                                                                                'reality',
                                                                                {
                                                                                    ...parameters.reality,
                                                                                    minClientVer:
                                                                                        value
                                                                                }
                                                                            )
                                                                        }
                                                                        value={
                                                                            parameters.reality
                                                                                .minClientVer
                                                                        }
                                                                    />
                                                                    {selectedExistingRealityWithoutVersion?.length ? (
                                                                        <Checkbox
                                                                            checked={Boolean(
                                                                                parameters.updateExistingRealityCompatibility
                                                                            )}
                                                                            label={t(
                                                                                'quick-deploy.apply-existing-reality-compatibility'
                                                                            )}
                                                                            onChange={(event) =>
                                                                                setParameter(
                                                                                    'updateExistingRealityCompatibility',
                                                                                    event
                                                                                        .currentTarget
                                                                                        .checked
                                                                                )
                                                                            }
                                                                        />
                                                                    ) : null}
                                                                    <Text c="dimmed" size="xs">
                                                                        {t(
                                                                            'quick-deploy.current-reality-compatibility',
                                                                            {
                                                                                mihomo: realityCompatibility.mihomo
                                                                                    ? t(
                                                                                          'quick-deploy.compatible'
                                                                                      )
                                                                                    : t(
                                                                                          'quick-deploy.may-not-connect'
                                                                                      ),
                                                                                singbox:
                                                                                    realityCompatibility.singbox
                                                                                        ? t(
                                                                                              'quick-deploy.compatible'
                                                                                          )
                                                                                        : t(
                                                                                              'quick-deploy.may-not-connect'
                                                                                          )
                                                                            }
                                                                        )}
                                                                    </Text>
                                                                </>
                                                            )}
                                                        </Stack>
                                                    )}

                                                    {needsTls && (
                                                        <Stack gap="xs">
                                                            <Text fw={600} size="sm">
                                                                {t('quick-deploy.tls-settings')}
                                                            </Text>
                                                            {parameters.coreType === 'singbox' && (
                                                                <Select
                                                                    data={[
                                                                        {
                                                                            value: 'panel',
                                                                            label: t(
                                                                                'quick-deploy.panel-certificate'
                                                                            )
                                                                        },
                                                                        {
                                                                            value: 'manual',
                                                                            label: t(
                                                                                'quick-deploy.custom-certificate'
                                                                            )
                                                                        }
                                                                    ]}
                                                                    label={t(
                                                                        'quick-deploy.certificate-source'
                                                                    )}
                                                                    onChange={(value) =>
                                                                        setParameter('tls', {
                                                                            ...parameters.tls,
                                                                            source:
                                                                                value === 'panel'
                                                                                    ? 'panel'
                                                                                    : 'manual'
                                                                        })
                                                                    }
                                                                    value={
                                                                        parameters.tls.source ??
                                                                        'manual'
                                                                    }
                                                                />
                                                            )}
                                                            {parameters.tls.source === 'panel' &&
                                                            parameters.coreType === 'singbox' ? (
                                                                <Text c="dimmed" size="xs">
                                                                    {panelTlsCertificate?.status ===
                                                                    'ready'
                                                                        ? `${panelTlsCertificate.primaryDomain ?? '—'} · ${panelTlsCertificate.notAfter ?? '—'}`
                                                                        : (panelTlsCertificate?.statusMessage ??
                                                                          t(
                                                                              'quick-deploy.panel-certificate-unavailable'
                                                                          ))}
                                                                </Text>
                                                            ) : (
                                                                <SimpleGrid cols={2}>
                                                                    <TextInput
                                                                        label={t(
                                                                            'quick-deploy.certificate-file'
                                                                        )}
                                                                        onChange={(event) =>
                                                                            setParameter('tls', {
                                                                                ...parameters.tls,
                                                                                certificateFile:
                                                                                    event
                                                                                        .currentTarget
                                                                                        .value
                                                                            })
                                                                        }
                                                                        required
                                                                        value={
                                                                            parameters.tls
                                                                                .certificateFile
                                                                        }
                                                                    />
                                                                    <TextInput
                                                                        label={t(
                                                                            'quick-deploy.key-file'
                                                                        )}
                                                                        onChange={(event) =>
                                                                            setParameter('tls', {
                                                                                ...parameters.tls,
                                                                                keyFile:
                                                                                    event
                                                                                        .currentTarget
                                                                                        .value
                                                                            })
                                                                        }
                                                                        required
                                                                        value={
                                                                            parameters.tls.keyFile
                                                                        }
                                                                    />
                                                                </SimpleGrid>
                                                            )}
                                                        </Stack>
                                                    )}
                                                </Stack>
                                            </Accordion.Panel>
                                        </Accordion.Item>
                                    </Accordion>
                                </Stack>
                            </Card>
                        </Stack>
                    )}

                    {activeStep === 1 && plan && (
                        <Stack>
                            <SimpleGrid cols={{ base: 1, sm: 2 }}>
                                <Card padding="sm" withBorder>
                                    <Text c="dimmed" size="xs">
                                        {t('quick-deploy.node')}
                                    </Text>
                                    <Text fw={600}>{plan.node.name}</Text>
                                </Card>
                                <Card padding="sm" withBorder>
                                    <Text c="dimmed" size="xs">
                                        {t('quick-deploy.config-profile')}
                                    </Text>
                                    <Text fw={600}>{plan.profile.name}</Text>
                                </Card>
                            </SimpleGrid>
                            {plan.nodeWillSwitchProfile && (
                                <Alert color="yellow" icon={<TbAlertTriangle />}>
                                    {t('quick-deploy.profile-switch-preview')}
                                </Alert>
                            )}
                            <Text size="sm">
                                {t('quick-deploy.preview-summary', {
                                    inbounds: plan.inbounds.filter((item) => item.willCreateInbound)
                                        .length,
                                    hosts: plan.hosts.filter((item) => item.willCreateHost).length
                                })}
                            </Text>
                            <Table.ScrollContainer minWidth={720}>
                                <Table striped withTableBorder>
                                    <Table.Thead>
                                        <Table.Tr>
                                            <Table.Th>{t('quick-deploy.protocol')}</Table.Th>
                                            <Table.Th>Tag</Table.Th>
                                            <Table.Th>{t('quick-deploy.port')}</Table.Th>
                                            <Table.Th>{t('quick-deploy.transport')}</Table.Th>
                                            <Table.Th>{t('quick-deploy.security')}</Table.Th>
                                            <Table.Th>{t('quick-deploy.domain-or-sni')}</Table.Th>
                                            <Table.Th>Host</Table.Th>
                                        </Table.Tr>
                                    </Table.Thead>
                                    <Table.Tbody>
                                        {plan.inbounds.map((item, index) => (
                                            <Table.Tr key={item.presetId}>
                                                <Table.Td>{item.preset.title}</Table.Td>
                                                <Table.Td>{item.inbound.tag}</Table.Td>
                                                <Table.Td>{plan.hosts[index].port}</Table.Td>
                                                <Table.Td>{plan.hosts[index].transport}</Table.Td>
                                                <Table.Td>{plan.hosts[index].security}</Table.Td>
                                                <Table.Td>
                                                    {item.domainOrServerName || '—'}
                                                </Table.Td>
                                                <Table.Td>
                                                    <Badge
                                                        color={
                                                            plan.hosts[index].willCreateHost
                                                                ? 'teal'
                                                                : 'gray'
                                                        }
                                                    >
                                                        {plan.hosts[index].willCreateHost
                                                            ? t('quick-deploy.create')
                                                            : plan.hosts[index].enabled
                                                              ? t('quick-deploy.skip-existing')
                                                              : t('quick-deploy.skip-optional')}
                                                    </Badge>
                                                </Table.Td>
                                            </Table.Tr>
                                        ))}
                                    </Table.Tbody>
                                </Table>
                            </Table.ScrollContainer>
                            {selectedSquadUuids.length > 0 && (
                                <Alert color="teal">
                                    {t('quick-deploy.preview-squads', {
                                        names: selectedSquadUuids
                                            .map(
                                                (uuid) =>
                                                    internalSquads.find((s) => s.uuid === uuid)
                                                        ?.name ?? uuid
                                            )
                                            .join('、')
                                    })}
                                </Alert>
                            )}
                            {hasSingBoxHy2 && createDefaultHy2Hopping && (
                                <Alert color="blue">
                                    {t('quick-deploy.preview-hy2-hopping')}
                                </Alert>
                            )}
                        </Stack>
                    )}

                    {activeStep === 2 && result && (
                        <Stack>
                            <Group>
                                <ThemeIcon
                                    color={result.outcome === 'success' ? 'teal' : 'yellow'}
                                    radius="xl"
                                    size="lg"
                                >
                                    <TbRocket />
                                </ThemeIcon>
                                <Stack gap={0}>
                                    <Text fw={700}>
                                        {t(`quick-deploy.outcome.${result.outcome}`)}
                                    </Text>
                                    <Text c="dimmed" size="sm">
                                        {t('quick-deploy.result-help')}
                                    </Text>
                                </Stack>
                            </Group>
                            <ResultRow
                                label={t('quick-deploy.result.profile')}
                                result={result.configProfile}
                            />
                            <ResultRow
                                label={t('quick-deploy.result.node-inbounds')}
                                result={result.nodeInbounds}
                            />
                            {result.hosts.map((hostResult) => (
                                <ResultRow
                                    key={hostResult.presetId}
                                    label={`${t('quick-deploy.result.host')}: ${
                                        getQuickDeployCapability(hostResult.presetId).title
                                    }`}
                                    result={hostResult}
                                />
                            ))}
                            {squadResult && (
                                <ResultRow
                                    label={t('quick-deploy.result.squads')}
                                    result={squadResult}
                                />
                            )}
                            {hoppingResult && (
                                <ResultRow
                                    label={t('quick-deploy.result.hopping')}
                                    result={hoppingResult}
                                />
                            )}
                            <ResultRow
                                label={t('quick-deploy.result.node-apply')}
                                result={result.nodeApply}
                            />
                            {result.rollback.status !== 'skipped' && (
                                <ResultRow
                                    label={t('quick-deploy.result.rollback')}
                                    result={result.rollback}
                                />
                            )}
                            {!squadResult && (
                                <Alert color="yellow" icon={<TbAlertTriangle />}>
                                    {t('quick-deploy.squad-reminder-tip')}
                                </Alert>
                            )}
                        </Stack>
                    )}

                    <Divider />
                    <Group justify="space-between">
                        {activeStep === 1 ? (
                            <Button
                                disabled={isDeploying}
                                leftSection={<TbArrowLeft />}
                                onClick={() => setActiveStep(0)}
                                variant="default"
                            >
                                {t('quick-deploy.back')}
                            </Button>
                        ) : (
                            <div />
                        )}

                        {activeStep === 0 && (
                            <Button
                                disabled={!canPreview}
                                onClick={createPreview}
                                rightSection={<TbArrowRight />}
                            >
                                {t('quick-deploy.generate-preview')}
                            </Button>
                        )}
                        {activeStep === 1 && (
                            <Button loading={isDeploying} onClick={deploy}>
                                {t('quick-deploy.confirm-deploy')}
                            </Button>
                        )}
                        {activeStep === 2 && (
                            <Group gap="xs">
                                {parameters.coreType === 'xray' && parameters.nodeUuid && (
                                    <Button
                                        leftSection={<TbRoute size={16} />}
                                        onClick={() => {
                                            const nodeUuid = parameters.nodeUuid
                                            hide()
                                            showModal('nodes_relayNodeModal', {
                                                initialNodeUuid: nodeUuid
                                            })
                                        }}
                                        variant="light"
                                    >
                                        {t('quick-deploy.next-configure-relay')}
                                    </Button>
                                )}
                                <Button onClick={hide}>{t('common.action.close')}</Button>
                            </Group>
                        )}
                    </Group>
                </Stack>
            )}
        </Modal>
    )
})
