import { EditUserRouteModal } from '@features/dashboard/speed-limits/components/edit-user-route-modal'
import { RouteUserSelect } from '@features/dashboard/speed-limits/components/route-user-select'
import {
    bytesPerSecondToMbps,
    getGostForwardNetwork,
    isHostCompatibleWithUserRoute,
    isLoopbackAddress,
    isPublicInboundCompatibilityAvailable,
    isUserRouteFormReady,
    resolveGostTargetAddress,
    resolveInboundListenAddress,
    mbpsToBytesPerSecond
} from '@features/dashboard/speed-limits/model/speed-limit'
import {
    createUserRoutesSequentially,
    getFailedRouteUserIds,
    type RouteBatchResult,
    type RouteBatchUser
} from '@features/dashboard/speed-limits/model/user-route-batch'
import {
    ActionIcon,
    Alert,
    Badge,
    Button,
    Card,
    Fieldset,
    Group,
    Modal,
    NumberInput,
    Paper,
    Progress,
    ScrollArea,
    Select,
    SimpleGrid,
    Stack,
    Switch,
    Table,
    Tabs,
    Text,
    TextInput,
    Tooltip
} from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'
import { notifications } from '@mantine/notifications'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
    TbBolt,
    TbGauge,
    TbInfoCircle,
    TbPlugConnected,
    TbRefresh,
    TbSearch,
    TbTrash
} from 'react-icons/tb'
import { useSearchParams } from 'react-router'

import {
    PortHoppingConfig,
    SpeedLimit,
    UserRoute,
    useCreatePortHoppingConfig,
    useCreateSpeedLimit,
    useCreateUserRouteQuietly,
    useDeletePortHoppingConfig,
    useDeleteSpeedLimit,
    useDeleteUserRoute,
    useGetConfigProfiles,
    useGetHosts,
    useGetNodes,
    useGetPortHoppingConfigs,
    useGetSpeedLimits,
    useGetUserRouteRuntime,
    useGetUserRoutes,
    useGetUsers,
    useReallocateUserRoutePort,
    useUpdatePortHoppingConfig,
    useUpdateSpeedLimit,
    useUpdateUserRoute
} from '@shared/api/hooks'
import { resolveErrorMessageKey } from '@shared/api/hooks/user-routes/user-route-mutation-feedback'
import { LoadingScreen, Page, PageHeaderShared } from '@shared/ui'

const formatRate = (value: number, unlimitedLabel: string) =>
    value === 0 ? unlimitedLabel : `${bytesPerSecondToMbps(value).toLocaleString()} Mbps`

function NodeRuntimeChip({ nodeName, nodeUuid }: { nodeName: string; nodeUuid: string }) {
    const { t } = useTranslation()
    const { data, isFetching, refetch } = useGetUserRouteRuntime({
        route: { nodeUuid },
        rQueryParams: { enabled: true, refetchInterval: 30_000, staleTime: 10_000 }
    })

    const color = data?.running && data.installed ? 'teal' : data ? 'red' : 'gray'
    const label =
        isFetching && !data
            ? t('speed-limits.runtime.checking')
            : data?.running
              ? t('speed-limits.runtime.confirmed')
              : t('speed-limits.runtime.unavailable')

    return (
        <Paper px="xs" py={4} radius="md" withBorder>
            <Group gap={6} wrap="nowrap">
                <Text fw={500} size="xs">
                    {nodeName}
                </Text>
                <Tooltip
                    label={
                        data?.portHopping.error ??
                        data?.error ??
                        (data
                            ? `GOST ${data.gostVersion ?? ''} · ${data.services} services · nftables ${data.portHopping.rules}`
                            : t('speed-limits.runtime.health-unavailable'))
                    }
                >
                    <Badge color={color} size="sm" variant="light">
                        {label}
                    </Badge>
                </Tooltip>
                <ActionIcon
                    aria-label={t('speed-limits.runtime.refresh')}
                    onClick={() => void refetch()}
                    size="xs"
                    variant="subtle"
                >
                    <TbRefresh size={13} />
                </ActionIcon>
            </Group>
        </Paper>
    )
}

export function SpeedLimitsPage() {
    const { t } = useTranslation()
    const [searchParams] = useSearchParams()
    const { data: speedLimits, isLoading: speedsLoading } = useGetSpeedLimits()
    const { data: routes, isLoading: routesLoading } = useGetUserRoutes()
    const { data: hoppingConfigs, isLoading: hoppingLoading } = useGetPortHoppingConfigs()
    const { data: nodes } = useGetNodes()
    const { data: profilesResponse } = useGetConfigProfiles()
    const { data: hosts } = useGetHosts()
    const { data: usersData } = useGetUsers({ query: { size: 500, start: 0 } })

    const createSpeed = useCreateSpeedLimit()
    const updateSpeed = useUpdateSpeedLimit()
    const deleteSpeed = useDeleteSpeedLimit()
    const createRoute = useCreateUserRouteQuietly()
    const updateRoute = useUpdateUserRoute()
    const deleteRoute = useDeleteUserRoute()
    const reallocatePort = useReallocateUserRoutePort()
    const createHopping = useCreatePortHoppingConfig()
    const updateHopping = useUpdatePortHoppingConfig()
    const deleteHopping = useDeletePortHoppingConfig()

    const [activeTab, setActiveTab] = useState<'routes' | 'policies' | 'hopping'>('routes')
    const [helpOpened, { toggle: toggleHelp }] = useDisclosure(false)
    const [routeSearch, setRouteSearch] = useState(() => searchParams.get('q') ?? '')
    const [routeNodeFilter, setRouteNodeFilter] = useState<string | null>(
        () => searchParams.get('nodeUuid') ?? null
    )

    const [speedModalOpened, speedModal] = useDisclosure(false)
    const [routeModalOpened, routeModal] = useDisclosure(false)
    const [hoppingModalOpened, hoppingModal] = useDisclosure(false)
    const [editingSpeed, setEditingSpeed] = useState<SpeedLimit | null>(null)
    const [editingRoute, setEditingRoute] = useState<UserRoute | null>(null)
    const [speedName, setSpeedName] = useState('')
    const [downloadMbps, setDownloadMbps] = useState(20)
    const [uploadMbps, setUploadMbps] = useState(20)
    const [speedEnabled, setSpeedEnabled] = useState(true)

    const [routeUsers, setRouteUsers] = useState<RouteBatchUser[]>([])
    const [routeResults, setRouteResults] = useState<RouteBatchResult[]>([])
    const [creatingRoutes, setCreatingRoutes] = useState(false)
    const creatingRoutesRef = useRef(false)
    const [nodeUuid, setNodeUuid] = useState<string | null>(null)
    const [inboundUuid, setInboundUuid] = useState<string | null>(null)
    const [hostUuid, setHostUuid] = useState<string | null>(null)
    const [speedLimitUuid, setSpeedLimitUuid] = useState<string | null>(null)
    const [externalPort, setExternalPort] = useState<number | string>('')
    const [network, setNetwork] = useState<'tcp' | 'udp' | 'tcp,udp'>('tcp')
    const [safetyConfirmed, setSafetyConfirmed] = useState(false)
    const [allowPublicInbound, setAllowPublicInbound] = useState(false)
    const [portHoppingConfigUuid, setPortHoppingConfigUuid] = useState<string | null>(null)

    const [editingHopping, setEditingHopping] = useState<PortHoppingConfig | null>(null)
    const [hoppingInboundUuid, setHoppingInboundUuid] = useState<string | null>(null)
    const [poolStart, setPoolStart] = useState<number | string>(20_000)
    const [poolEnd, setPoolEnd] = useState<number | string>(29_999)
    const [portsPerUser, setPortsPerUser] = useState<number | string>(20)
    const [hopIntervalSeconds, setHopIntervalSeconds] = useState<number | string>(30)
    const [hoppingEnabled, setHoppingEnabled] = useState(true)

    const userMap = useMemo(
        () => new Map(usersData?.users.map((user) => [user.id, user.username]) ?? []),
        [usersData]
    )
    const nodeMap = useMemo(
        () => new Map(nodes?.map((node) => [node.uuid, node.name]) ?? []),
        [nodes]
    )
    const hostMap = useMemo(
        () => new Map(hosts?.map((host) => [host.uuid, host.remark]) ?? []),
        [hosts]
    )
    const profiles = profilesResponse?.configProfiles
    const editingInbound = profiles
        ?.flatMap((profile) => profile.inbounds)
        .find((inbound) => inbound.uuid === editingRoute?.configProfileInboundUuid)
    const selectedNode = nodes?.find((node) => node.uuid === nodeUuid)
    const selectedNodeProfiles = profiles?.filter(
        (profile) =>
            profile.uuid === selectedNode?.configProfile.activeConfigProfileUuid ||
            profile.uuid === selectedNode?.configProfile.activeSingBoxConfigProfileUuid
    )
    const selectedNodeInbounds = useMemo(
        () =>
            selectedNodeProfiles?.flatMap((profile) =>
                profile.inbounds.map((inbound) => ({
                    ...inbound,
                    coreType: profile.coreType,
                    profileUuid: profile.uuid
                }))
            ) ?? [],
        [selectedNodeProfiles]
    )
    const selectedInbound = selectedNodeInbounds.find((inbound) => inbound.uuid === inboundUuid)
    const selectedProfile = selectedNodeProfiles?.find(
        (profile) => profile.uuid === selectedInbound?.profileUuid
    )
    const inboundOptions = useMemo(
        () =>
            selectedNodeInbounds
                .filter((inbound) => inbound.port !== null)
                .map((inbound) => ({
                    label: `${inbound.coreType} · ${inbound.tag} · ${inbound.type} · :${inbound.port}`,
                    value: inbound.uuid
                })),
        [selectedNodeInbounds]
    )
    const hostOptions = useMemo(
        () =>
            hosts
                ?.filter(
                    (host) =>
                        nodeUuid &&
                        selectedInbound &&
                        isHostCompatibleWithUserRoute(host, nodeUuid, selectedInbound)
                )
                .map((host) => ({
                    label: `${host.remark} · ${host.address}:${host.port}`,
                    value: host.uuid
                })) ?? [],
        [hosts, nodeUuid, selectedInbound]
    )
    const selectedHost = hosts?.find((host) => host.uuid === hostUuid)
    const internalAddress = resolveInboundListenAddress(
        selectedInbound?.rawInbound,
        selectedProfile?.config,
        selectedInbound?.tag ?? ''
    )
    const inboundIsLoopback = isLoopbackAddress(internalAddress)
    const publicCompatibilityAvailable = isPublicInboundCompatibilityAvailable(
        selectedInbound?.coreType,
        internalAddress
    )
    const usePublicCompatibility = publicCompatibilityAvailable && allowPublicInbound
    const gostTargetAddress = resolveGostTargetAddress(
        internalAddress,
        selectedInbound?.coreType,
        usePublicCompatibility
    )
    const effectiveSafetyConfirmed = inboundIsLoopback ? true : safetyConfirmed

    const routeFormReady = isUserRouteFormReady({
        userId: routeUsers[0]?.value ?? null,
        nodeUuid,
        inboundUuid,
        hostUuid,
        selectedInbound,
        selectedHost,
        internalAddress,
        externalPort: routeUsers.length > 1 ? '' : externalPort,
        portHoppingConfigUuid,
        safetyConfirmed: effectiveSafetyConfirmed,
        coreType: selectedInbound?.coreType,
        allowPublicInbound: usePublicCompatibility
    })
    const hoppingInboundOptions = useMemo(() => {
        const options = new Map<string, { label: string; value: string }>()
        for (const node of nodes ?? []) {
            const profile = profiles?.find(
                (item) => item.uuid === node.configProfile.activeSingBoxConfigProfileUuid
            )
            for (const inbound of profile?.inbounds ?? []) {
                const raw = inbound.rawInbound as { type?: unknown } | null | undefined
                if (raw?.type !== 'hysteria2') continue
                options.set(inbound.uuid, {
                    label: `${node.name} · ${inbound.tag} · :${inbound.port ?? t('speed-limits.common.dynamic')}`,
                    value: inbound.uuid
                })
            }
        }
        return [...options.values()]
    }, [nodes, profiles, t])
    const hoppingInboundMap = useMemo(
        () => new Map(hoppingInboundOptions.map((option) => [option.value, option.label])),
        [hoppingInboundOptions]
    )
    const routeHoppingOptions = useMemo(
        () =>
            hoppingConfigs
                ?.filter(
                    (config) => config.enabled && config.configProfileInboundUuid === inboundUuid
                )
                .map((config) => ({
                    label: t('speed-limits.hopping.route-option', {
                        start: config.poolStart,
                        end: config.poolEnd,
                        ports: config.portsPerUser,
                        seconds: config.hopIntervalSeconds
                    }),
                    value: config.uuid
                })) ?? [],
        [hoppingConfigs, inboundUuid, t]
    )
    const isSingBoxHy2Inbound =
        selectedInbound?.coreType === 'singbox' &&
        (selectedInbound.rawInbound as { type?: unknown } | null | undefined)?.type === 'hysteria2'

    // Auto-select single compatible Host or single Port Hopping pool to minimize clicks.
    useEffect(() => {
        if (!inboundUuid) return
        if (!hostUuid && hostOptions.length === 1) {
            setHostUuid(hostOptions[0].value)
        }
    }, [hostOptions, hostUuid, inboundUuid])

    useEffect(() => {
        if (!inboundUuid || !isSingBoxHy2Inbound) return
        if (!portHoppingConfigUuid && routeHoppingOptions.length === 1) {
            setPortHoppingConfigUuid(routeHoppingOptions[0].value)
        }
    }, [inboundUuid, isSingBoxHy2Inbound, portHoppingConfigUuid, routeHoppingOptions])

    const activeRuntimeNodes = useMemo(() => {
        const uuids = new Set<string>()
        for (const route of routes ?? []) uuids.add(route.nodeUuid)
        for (const node of nodes ?? []) {
            if (node.isConnected) uuids.add(node.uuid)
        }
        return Array.from(uuids)
            .map((uuid) => ({
                uuid,
                name: nodeMap.get(uuid) ?? uuid.slice(0, 8)
            }))
            .sort((a, b) => a.name.localeCompare(b.name))
    }, [nodeMap, nodes, routes])

    const filteredRoutes = useMemo(() => {
        const query = routeSearch.trim().toLowerCase()
        return (routes ?? []).filter((route) => {
            if (routeNodeFilter && route.nodeUuid !== routeNodeFilter) return false
            if (!query) return true
            const username = (userMap.get(route.userId) ?? `#${route.userId}`).toLowerCase()
            const nodeName = (nodeMap.get(route.nodeUuid) ?? route.nodeUuid).toLowerCase()
            const hostName = (hostMap.get(route.hostUuid) ?? route.hostUuid).toLowerCase()
            return (
                username.includes(query) ||
                nodeName.includes(query) ||
                hostName.includes(query) ||
                String(route.externalPort).includes(query) ||
                String(route.internalPort).includes(query)
            )
        })
    }, [hostMap, nodeMap, routeNodeFilter, routeSearch, routes, userMap])

    const handleSelectRouteNode = (value: string | null) => {
        setNodeUuid(value)
        setHostUuid(null)
        setPortHoppingConfigUuid(null)
        setAllowPublicInbound(false)
        setSafetyConfirmed(false)

        if (!value) {
            setInboundUuid(null)
            return
        }
        const node = nodes?.find((item) => item.uuid === value)
        const nodeProfiles = profiles?.filter(
            (profile) =>
                profile.uuid === node?.configProfile.activeConfigProfileUuid ||
                profile.uuid === node?.configProfile.activeSingBoxConfigProfileUuid
        )
        const inbounds =
            nodeProfiles?.flatMap((profile) =>
                profile.inbounds
                    .filter((inbound) => inbound.port !== null)
                    .map((inbound) => ({
                        ...inbound,
                        coreType: profile.coreType,
                        profileUuid: profile.uuid
                    }))
            ) ?? []

        if (inbounds.length === 1) {
            setInboundUuid(inbounds[0].uuid)
            setNetwork(getGostForwardNetwork(inbounds[0].type ?? '', inbounds[0].network))
        } else {
            setInboundUuid(null)
        }
    }

    const openSpeedModal = (speed?: SpeedLimit) => {
        setEditingSpeed(speed ?? null)
        setSpeedName(speed?.name ?? '')
        setDownloadMbps(speed ? bytesPerSecondToMbps(speed.downloadBytesPerSecond) : 20)
        setUploadMbps(speed ? bytesPerSecondToMbps(speed.uploadBytesPerSecond) : 20)
        setSpeedEnabled(speed?.enabled ?? true)
        speedModal.open()
    }

    const saveSpeed = () => {
        if (!speedName.trim()) return
        const values = {
            name: speedName.trim(),
            downloadBytesPerSecond: mbpsToBytesPerSecond(downloadMbps),
            uploadBytesPerSecond: mbpsToBytesPerSecond(uploadMbps),
            enabled: speedEnabled
        }
        const onSuccess = () => speedModal.close()
        if (editingSpeed) {
            updateSpeed.mutate({
                variables: { uuid: editingSpeed.uuid, ...values },
                mutationFns: { onSuccess }
            })
        } else {
            createSpeed.mutate({ variables: values, mutationFns: { onSuccess } })
        }
    }

    const openHoppingModal = (config?: PortHoppingConfig) => {
        setEditingHopping(config ?? null)
        setHoppingInboundUuid(config?.configProfileInboundUuid ?? null)
        setPoolStart(config?.poolStart ?? 20_000)
        setPoolEnd(config?.poolEnd ?? 29_999)
        setPortsPerUser(config?.portsPerUser ?? 20)
        setHopIntervalSeconds(config?.hopIntervalSeconds ?? 30)
        setHoppingEnabled(config?.enabled ?? true)
        hoppingModal.open()
    }

    const saveHopping = () => {
        if (
            !hoppingInboundUuid ||
            typeof poolStart !== 'number' ||
            typeof poolEnd !== 'number' ||
            typeof portsPerUser !== 'number' ||
            typeof hopIntervalSeconds !== 'number'
        ) {
            return
        }
        if (poolStart >= poolEnd || poolEnd - poolStart + 1 < portsPerUser) {
            notifications.show({
                color: 'red',
                title: t('speed-limits.notifications.invalid-pool-title'),
                message: t('speed-limits.notifications.invalid-pool-message')
            })
            return
        }

        const values = {
            poolStart,
            poolEnd,
            portsPerUser,
            hopIntervalSeconds,
            enabled: hoppingEnabled
        }
        const mutationFns = { onSuccess: hoppingModal.close }
        if (editingHopping) {
            updateHopping.mutate({
                route: { uuid: editingHopping.uuid },
                variables: values,
                mutationFns
            })
        } else {
            createHopping.mutate({
                variables: { configProfileInboundUuid: hoppingInboundUuid, ...values },
                mutationFns
            })
        }
    }

    const quickCreateDefaultHoppingPool = async () => {
        if (!inboundUuid) return
        try {
            const created = await createHopping.mutateAsync({
                variables: {
                    configProfileInboundUuid: inboundUuid,
                    poolStart: 20_000,
                    poolEnd: 29_999,
                    portsPerUser: 20,
                    hopIntervalSeconds: 30,
                    enabled: true
                }
            })
            setPortHoppingConfigUuid(created.uuid)
            notifications.show({
                color: 'teal',
                title: t('common.message.success'),
                message: t('speed-limits.hopping.quick-created')
            })
        } catch (error) {
            notifications.show({
                color: 'red',
                title: t('common.message.error'),
                message: error instanceof Error ? error.message : String(error)
            })
        }
    }

    const resetRouteForm = () => {
        setRouteUsers([])
        setRouteResults([])
        setInboundUuid(null)
        setHostUuid(null)
        setSpeedLimitUuid(null)
        setPortHoppingConfigUuid(null)
        setExternalPort('')
        setNetwork('tcp')
        setSafetyConfirmed(false)
        setAllowPublicInbound(false)
        const initialNode =
            routeNodeFilter ?? (nodes?.length === 1 ? nodes[0].uuid : null)
        if (initialNode) {
            handleSelectRouteNode(initialNode)
        } else {
            setNodeUuid(null)
        }
    }

    const saveRoute = async () => {
        if (creatingRoutesRef.current) return
        if (!gostTargetAddress || !effectiveSafetyConfirmed) {
            notifications.show({
                color: 'red',
                title: t('speed-limits.notifications.loopback-required-title'),
                message: t('speed-limits.notifications.loopback-required-message')
            })
            return
        }
        if (
            !routeFormReady ||
            routeUsers.length === 0 ||
            !nodeUuid ||
            !inboundUuid ||
            !hostUuid ||
            !selectedInbound?.port
        ) {
            return
        }

        creatingRoutesRef.current = true
        setCreatingRoutes(true)
        try {
            const results = await createUserRoutesSequentially({
                users: routeUsers,
                input: {
                    nodeUuid,
                    inboundUuid,
                    hostUuid,
                    speedLimitUuid,
                    portHoppingConfigUuid,
                    externalPort,
                    allowPublicInbound: usePublicCompatibility,
                    internalAddress: gostTargetAddress,
                    internalPort: selectedInbound.port,
                    network
                },
                create: (variables) => createRoute.mutateAsync({ variables }),
                onProgress: setRouteResults
            })
            const failedIds = new Set(getFailedRouteUserIds(results))
            setRouteUsers((users) => users.filter((user) => failedIds.has(user.value)))
        } finally {
            creatingRoutesRef.current = false
            setCreatingRoutes(false)
        }
    }

    const routeSuccessCount = routeResults.filter((result) => result.status === 'success').length
    const routeFailureCount = routeResults.filter((result) => result.status === 'failed').length

    if (speedsLoading || routesLoading || hoppingLoading) return <LoadingScreen />

    return (
        <Page title={t('speed-limits.title')}>
            <PageHeaderShared
                actions={
                    <Group gap="xs">
                        <Button
                            leftSection={<TbInfoCircle size={16} />}
                            onClick={toggleHelp}
                            variant={helpOpened ? 'light' : 'subtle'}
                        >
                            {t('speed-limits.help-toggle')}
                        </Button>
                        <Button
                            leftSection={<TbPlugConnected size={16} />}
                            onClick={() => {
                                resetRouteForm()
                                routeModal.open()
                            }}
                        >
                            {t('speed-limits.routes.new')}
                        </Button>
                    </Group>
                }
                icon={<TbGauge size={24} />}
                title={t('speed-limits.title')}
            />

            {helpOpened && (
                <SimpleGrid cols={{ base: 1, lg: 2 }} mb="md" spacing="sm">
                    <Alert color="orange" title={t('speed-limits.alerts.explicit-title')}>
                        {t('speed-limits.alerts.explicit-description')}
                    </Alert>
                    <Alert color="yellow" title={t('speed-limits.alerts.assignment-title')}>
                        {t('speed-limits.alerts.assignment-description')}
                    </Alert>
                </SimpleGrid>
            )}

            {activeRuntimeNodes.length > 0 && (
                <Card mb="md" padding="sm" radius="md" withBorder>
                    <Group gap="xs" wrap="wrap">
                        <Text c="dimmed" fw={600} size="xs">
                            {t('speed-limits.runtime.node-bar-title')}
                        </Text>
                        {activeRuntimeNodes.map((node) => (
                            <NodeRuntimeChip
                                key={node.uuid}
                                nodeName={node.name}
                                nodeUuid={node.uuid}
                            />
                        ))}
                    </Group>
                </Card>
            )}

            <Tabs
                onChange={(value) =>
                    value && setActiveTab(value as 'routes' | 'policies' | 'hopping')
                }
                value={activeTab}
            >
                <Tabs.List mb="md">
                    <Tabs.Tab
                        rightSection={
                            <Badge color="teal" size="xs" variant="light">
                                {routes?.length ?? 0}
                            </Badge>
                        }
                        value="routes"
                    >
                        {t('speed-limits.routes.title')}
                    </Tabs.Tab>
                    <Tabs.Tab
                        rightSection={
                            <Badge color="blue" size="xs" variant="light">
                                {speedLimits?.length ?? 0}
                            </Badge>
                        }
                        value="policies"
                    >
                        {t('speed-limits.policies.title')}
                    </Tabs.Tab>
                    <Tabs.Tab
                        rightSection={
                            <Badge color="violet" size="xs" variant="light">
                                {hoppingConfigs?.length ?? 0}
                            </Badge>
                        }
                        value="hopping"
                    >
                        {t('speed-limits.hopping.title')}
                    </Tabs.Tab>
                </Tabs.List>

                <Tabs.Panel value="routes">
                    <Card withBorder>
                        <Group justify="space-between" mb="md" wrap="wrap">
                            <Group gap="xs" style={{ flex: 1 }} wrap="wrap">
                                <TextInput
                                    leftSection={<TbSearch size={15} />}
                                    onChange={(event) => setRouteSearch(event.currentTarget.value)}
                                    placeholder={t('speed-limits.routes.search-placeholder')}
                                    style={{ minWidth: 220, flex: '1 1 240px', maxWidth: 360 }}
                                    value={routeSearch}
                                />
                                <Select
                                    clearable
                                    data={
                                        nodes?.map((node) => ({
                                            label: node.name,
                                            value: node.uuid
                                        })) ?? []
                                    }
                                    onChange={setRouteNodeFilter}
                                    placeholder={t('speed-limits.routes.filter-node')}
                                    style={{ minWidth: 180 }}
                                    value={routeNodeFilter}
                                />
                            </Group>
                            <Text c="dimmed" size="xs">
                                {t('speed-limits.routes.count-summary', {
                                    shown: filteredRoutes.length,
                                    total: routes?.length ?? 0
                                })}
                            </Text>
                        </Group>
                        <Table.ScrollContainer minWidth={780}>
                            <Table striped withTableBorder>
                                <Table.Thead>
                                    <Table.Tr>
                                        <Table.Th>{t('speed-limits.routes.user-node')}</Table.Th>
                                        <Table.Th>{t('speed-limits.fields.ports')}</Table.Th>
                                        <Table.Th>{t('speed-limits.fields.policy')}</Table.Th>
                                        <Table.Th>{t('speed-limits.common.enabled')}</Table.Th>
                                        <Table.Th />
                                    </Table.Tr>
                                </Table.Thead>
                                <Table.Tbody>
                                    {filteredRoutes.map((route: UserRoute) => (
                                        <Table.Tr key={route.uuid}>
                                            <Table.Td>
                                                <Group gap="xs">
                                                    <Text fw={600} size="sm">
                                                        {userMap.get(route.userId) ??
                                                            t('speed-limits.routes.user-fallback', {
                                                                id: route.userId
                                                            })}
                                                    </Text>
                                                    {route.hopStartPort !== null && (
                                                        <Badge
                                                            color="violet"
                                                            size="xs"
                                                            variant="light"
                                                        >
                                                            HY2 Hopping
                                                        </Badge>
                                                    )}
                                                </Group>
                                                <Text c="dimmed" size="xs">
                                                    {nodeMap.get(route.nodeUuid) ?? route.nodeUuid}{' '}
                                                    ·{' '}
                                                    {hostMap.get(route.hostUuid) ?? route.hostUuid}
                                                </Text>
                                            </Table.Td>
                                            <Table.Td>
                                                <Text ff="monospace" size="sm">
                                                    :{route.externalPort} → {route.internalAddress}:
                                                    {route.internalPort}/{route.network}
                                                </Text>
                                                {route.hopStartPort !== null &&
                                                    route.hopEndPort !== null && (
                                                        <Text c="violet" size="xs">
                                                            {t('speed-limits.routes.hy2-hopping', {
                                                                start: route.hopStartPort,
                                                                end: route.hopEndPort
                                                            })}
                                                        </Text>
                                                    )}
                                            </Table.Td>
                                            <Table.Td>
                                                <Select
                                                    allowDeselect
                                                    data={[
                                                        {
                                                            label: t(
                                                                'speed-limits.common.unlimited'
                                                            ),
                                                            value: ''
                                                        },
                                                        ...(speedLimits?.map((speed) => ({
                                                            label: speed.name,
                                                            value: speed.uuid
                                                        })) ?? [])
                                                    ]}
                                                    onChange={(value) =>
                                                        updateRoute.mutate({
                                                            variables: {
                                                                uuid: route.uuid,
                                                                speedLimitUuid: value || null
                                                            }
                                                        })
                                                    }
                                                    size="xs"
                                                    value={route.speedLimitUuid ?? ''}
                                                />
                                            </Table.Td>
                                            <Table.Td>
                                                <Switch
                                                    checked={route.enabled}
                                                    onChange={(event) =>
                                                        updateRoute.mutate({
                                                            variables: {
                                                                uuid: route.uuid,
                                                                enabled: event.currentTarget.checked
                                                            }
                                                        })
                                                    }
                                                />
                                            </Table.Td>
                                            <Table.Td>
                                                <Group gap={2} justify="flex-end" wrap="nowrap">
                                                    <Button
                                                        onClick={() => setEditingRoute(route)}
                                                        size="xs"
                                                        variant="subtle"
                                                    >
                                                        {t('common.action.edit')}
                                                    </Button>
                                                    <Tooltip
                                                        label={t(
                                                            'speed-limits.routes.reallocate-port'
                                                        )}
                                                    >
                                                        <ActionIcon
                                                            onClick={() =>
                                                                reallocatePort.mutate({
                                                                    route: { uuid: route.uuid }
                                                                })
                                                            }
                                                            variant="subtle"
                                                        >
                                                            <TbRefresh size={16} />
                                                        </ActionIcon>
                                                    </Tooltip>
                                                    <Tooltip
                                                        label={t(
                                                            'speed-limits.routes.remove-and-restore'
                                                        )}
                                                    >
                                                        <ActionIcon
                                                            color="red"
                                                            onClick={() =>
                                                                deleteRoute.mutate({
                                                                    route: { uuid: route.uuid }
                                                                })
                                                            }
                                                            variant="subtle"
                                                        >
                                                            <TbTrash size={16} />
                                                        </ActionIcon>
                                                    </Tooltip>
                                                </Group>
                                            </Table.Td>
                                        </Table.Tr>
                                    ))}
                                </Table.Tbody>
                            </Table>
                        </Table.ScrollContainer>
                    </Card>
                </Tabs.Panel>

                <Tabs.Panel value="policies">
                    <Card withBorder>
                        <Group justify="space-between" mb="md">
                            <div>
                                <Text fw={600}>{t('speed-limits.policies.title')}</Text>
                                <Text c="dimmed" size="sm">
                                    {t('speed-limits.policies.description')}
                                </Text>
                            </div>
                            <Button onClick={() => openSpeedModal()}>
                                {t('speed-limits.policies.new')}
                            </Button>
                        </Group>
                        <Table.ScrollContainer minWidth={620}>
                            <Table striped withTableBorder>
                                <Table.Thead>
                                    <Table.Tr>
                                        <Table.Th>{t('common.field.name')}</Table.Th>
                                        <Table.Th>{t('speed-limits.fields.download')}</Table.Th>
                                        <Table.Th>{t('speed-limits.fields.upload')}</Table.Th>
                                        <Table.Th>{t('common.field.status')}</Table.Th>
                                        <Table.Th />
                                    </Table.Tr>
                                </Table.Thead>
                                <Table.Tbody>
                                    {speedLimits?.map((speed) => (
                                        <Table.Tr
                                            key={speed.uuid}
                                            onDoubleClick={() => openSpeedModal(speed)}
                                        >
                                            <Table.Td>{speed.name}</Table.Td>
                                            <Table.Td>
                                                {formatRate(
                                                    speed.downloadBytesPerSecond,
                                                    t('speed-limits.common.unlimited')
                                                )}
                                            </Table.Td>
                                            <Table.Td>
                                                {formatRate(
                                                    speed.uploadBytesPerSecond,
                                                    t('speed-limits.common.unlimited')
                                                )}
                                            </Table.Td>
                                            <Table.Td>
                                                <Badge color={speed.enabled ? 'teal' : 'gray'}>
                                                    {speed.enabled
                                                        ? t('speed-limits.common.enabled')
                                                        : t(
                                                              'speed-limits.policies.unlimited-fallback'
                                                          )}
                                                </Badge>
                                            </Table.Td>
                                            <Table.Td>
                                                <Group gap="xs" justify="flex-end" wrap="nowrap">
                                                    <Button
                                                        onClick={() => openSpeedModal(speed)}
                                                        size="xs"
                                                        variant="subtle"
                                                    >
                                                        {t('common.action.edit')}
                                                    </Button>
                                                    <ActionIcon
                                                        color="red"
                                                        onClick={() =>
                                                            deleteSpeed.mutate({
                                                                route: { uuid: speed.uuid }
                                                            })
                                                        }
                                                        variant="subtle"
                                                    >
                                                        <TbTrash size={16} />
                                                    </ActionIcon>
                                                </Group>
                                            </Table.Td>
                                        </Table.Tr>
                                    ))}
                                </Table.Tbody>
                            </Table>
                        </Table.ScrollContainer>
                    </Card>
                </Tabs.Panel>

                <Tabs.Panel value="hopping">
                    <Card withBorder>
                        <Group justify="space-between" mb="md">
                            <div>
                                <Text fw={600}>{t('speed-limits.hopping.title')}</Text>
                                <Text c="dimmed" size="sm">
                                    {t('speed-limits.hopping.description')}
                                </Text>
                            </div>
                            <Button onClick={() => openHoppingModal()}>
                                {t('speed-limits.hopping.new')}
                            </Button>
                        </Group>
                        <Table.ScrollContainer minWidth={720}>
                            <Table striped withTableBorder>
                                <Table.Thead>
                                    <Table.Tr>
                                        <Table.Th>{t('speed-limits.hopping.inbound')}</Table.Th>
                                        <Table.Th>{t('speed-limits.hopping.pool')}</Table.Th>
                                        <Table.Th>{t('speed-limits.hopping.allocation')}</Table.Th>
                                        <Table.Th>{t('common.field.status')}</Table.Th>
                                        <Table.Th />
                                    </Table.Tr>
                                </Table.Thead>
                                <Table.Tbody>
                                    {hoppingConfigs?.map((config) => (
                                        <Table.Tr key={config.uuid}>
                                            <Table.Td>
                                                {hoppingInboundMap.get(
                                                    config.configProfileInboundUuid
                                                ) ?? config.configProfileInboundUuid}
                                            </Table.Td>
                                            <Table.Td>
                                                {config.poolStart}–{config.poolEnd} UDP
                                            </Table.Td>
                                            <Table.Td>
                                                {t('speed-limits.hopping.allocation-value', {
                                                    ports: config.portsPerUser,
                                                    seconds: config.hopIntervalSeconds
                                                })}
                                            </Table.Td>
                                            <Table.Td>
                                                <Badge color={config.enabled ? 'teal' : 'gray'}>
                                                    {config.enabled
                                                        ? t('speed-limits.common.enabled')
                                                        : t('speed-limits.common.disabled')}
                                                </Badge>
                                            </Table.Td>
                                            <Table.Td>
                                                <Group gap="xs" justify="flex-end" wrap="nowrap">
                                                    <Button
                                                        onClick={() => openHoppingModal(config)}
                                                        size="xs"
                                                        variant="subtle"
                                                    >
                                                        {t('common.action.edit')}
                                                    </Button>
                                                    <Tooltip
                                                        label={t(
                                                            'speed-limits.hopping.delete-tooltip'
                                                        )}
                                                    >
                                                        <ActionIcon
                                                            color="red"
                                                            onClick={() =>
                                                                deleteHopping.mutate({
                                                                    route: { uuid: config.uuid }
                                                                })
                                                            }
                                                            variant="subtle"
                                                        >
                                                            <TbTrash size={16} />
                                                        </ActionIcon>
                                                    </Tooltip>
                                                </Group>
                                            </Table.Td>
                                        </Table.Tr>
                                    ))}
                                </Table.Tbody>
                            </Table>
                        </Table.ScrollContainer>
                    </Card>
                </Tabs.Panel>
            </Tabs>

            {editingRoute && (
                <EditUserRouteModal
                    context={{
                        user:
                            userMap.get(editingRoute.userId) ??
                            t('speed-limits.routes.user-fallback', { id: editingRoute.userId }),
                        node: nodeMap.get(editingRoute.nodeUuid) ?? editingRoute.nodeUuid,
                        inbound: editingInbound
                            ? `${editingInbound.tag} · ${editingInbound.type}`
                            : editingRoute.configProfileInboundUuid,
                        host: hostMap.get(editingRoute.hostUuid) ?? editingRoute.hostUuid
                    }}
                    hoppingConfigs={hoppingConfigs ?? []}
                    key={editingRoute.uuid}
                    onClose={() => setEditingRoute(null)}
                    route={editingRoute}
                    speedLimits={speedLimits ?? []}
                />
            )}

            <Modal
                onClose={speedModal.close}
                opened={speedModalOpened}
                title={
                    editingSpeed
                        ? t('speed-limits.policies.edit')
                        : t('speed-limits.policies.create')
                }
            >
                <Stack>
                    <TextInput
                        label={t('common.field.name')}
                        onChange={(event) => setSpeedName(event.currentTarget.value)}
                        required
                        value={speedName}
                    />
                    <NumberInput
                        decimalScale={3}
                        label={t('speed-limits.fields.download-mbps')}
                        min={0}
                        onChange={(value) => setDownloadMbps(typeof value === 'number' ? value : 0)}
                        value={downloadMbps}
                    />
                    <NumberInput
                        decimalScale={3}
                        label={t('speed-limits.fields.upload-mbps')}
                        min={0}
                        onChange={(value) => setUploadMbps(typeof value === 'number' ? value : 0)}
                        value={uploadMbps}
                    />
                    <Switch
                        checked={speedEnabled}
                        label={t('speed-limits.policies.enabled-description')}
                        onChange={(event) => setSpeedEnabled(event.currentTarget.checked)}
                    />
                    <Button
                        loading={createSpeed.isPending || updateSpeed.isPending}
                        onClick={saveSpeed}
                    >
                        {t('common.action.save')}
                    </Button>
                </Stack>
            </Modal>

            <Modal
                closeOnClickOutside={!creatingRoutes}
                closeOnEscape={!creatingRoutes}
                onClose={() => {
                    if (!creatingRoutesRef.current) routeModal.close()
                }}
                opened={routeModalOpened}
                size="lg"
                title={t('speed-limits.routes.create')}
                withCloseButton={!creatingRoutes}
            >
                <Stack>
                    <Fieldset disabled={creatingRoutes} variant="unstyled">
                        <Stack gap="sm">
                            <RouteUserSelect
                                disabled={creatingRoutes}
                                onChange={(users) => {
                                    setRouteUsers(users)
                                    if (users.length > 1) setExternalPort('')
                                }}
                                value={routeUsers}
                            />
                            {routeUsers.length > 1 && (
                                <Alert color="blue">
                                    {t('speed-limits.batch.automatic-ports')}
                                </Alert>
                            )}
                            <SimpleGrid cols={{ base: 1, sm: 2 }}>
                                <Select
                                    data={
                                        nodes?.map((node) => ({
                                            label: node.name,
                                            value: node.uuid
                                        })) ?? []
                                    }
                                    label={t('speed-limits.fields.node')}
                                    onChange={handleSelectRouteNode}
                                    required
                                    searchable
                                    value={nodeUuid}
                                />
                                <Select
                                    data={inboundOptions}
                                    label={
                                        <Group gap={6}>
                                            <span>{t('speed-limits.fields.proxy-core-inbound')}</span>
                                            {selectedInbound && (
                                                <Badge color="gray" size="xs" variant="light">
                                                    {network.toUpperCase()}
                                                </Badge>
                                            )}
                                        </Group>
                                    }
                                    onChange={(value) => {
                                        setInboundUuid(value)
                                        setHostUuid(null)
                                        setPortHoppingConfigUuid(null)
                                        setAllowPublicInbound(false)
                                        setSafetyConfirmed(false)
                                        const inbound = selectedNodeInbounds.find(
                                            (item) => item.uuid === value
                                        )
                                        setNetwork(
                                            getGostForwardNetwork(
                                                inbound?.type ?? '',
                                                inbound?.network
                                            )
                                        )
                                    }}
                                    required
                                    value={inboundUuid}
                                />
                            </SimpleGrid>

                            {selectedInbound && inboundIsLoopback && (
                                <Badge color="teal" variant="light">
                                    {t('speed-limits.routes.loopback-ready-badge', {
                                        address: String(internalAddress)
                                    })}
                                </Badge>
                            )}
                            {selectedInbound &&
                                !inboundIsLoopback &&
                                !publicCompatibilityAvailable && (
                                    <Alert color="red">
                                        {t('speed-limits.routes.public-inbound-warning')}
                                    </Alert>
                                )}
                            {publicCompatibilityAvailable && (
                                <Alert color="yellow">
                                    <Stack gap="xs">
                                        <Switch
                                            checked={allowPublicInbound && safetyConfirmed}
                                            label={t(
                                                'speed-limits.routes.public-compatibility-one-step'
                                            )}
                                            onChange={(event) => {
                                                const checked = event.currentTarget.checked
                                                setAllowPublicInbound(checked)
                                                setSafetyConfirmed(checked)
                                            }}
                                        />
                                        <Text c="dimmed" size="xs">
                                            {t('speed-limits.routes.public-compatibility-warning')}
                                        </Text>
                                    </Stack>
                                </Alert>
                            )}

                            <SimpleGrid cols={{ base: 1, sm: 2 }}>
                                <Select
                                    data={hostOptions}
                                    disabled={!inboundUuid}
                                    label={t('speed-limits.fields.host')}
                                    onChange={setHostUuid}
                                    required
                                    searchable
                                    value={hostUuid}
                                />
                                <Select
                                    clearable
                                    data={
                                        speedLimits?.map((speed) => ({
                                            label: speed.name,
                                            value: speed.uuid
                                        })) ?? []
                                    }
                                    label={t('speed-limits.fields.speed-policy')}
                                    onChange={setSpeedLimitUuid}
                                    placeholder={t('speed-limits.common.unlimited')}
                                    value={speedLimitUuid}
                                />
                            </SimpleGrid>

                            {(routeHoppingOptions.length > 0 || isSingBoxHy2Inbound) && (
                                <Stack gap="xs">
                                    <Select
                                        clearable
                                        data={routeHoppingOptions}
                                        description={
                                            routeHoppingOptions.length > 0
                                                ? t(
                                                      'speed-limits.routes.hopping-available-description'
                                                  )
                                                : t(
                                                      'speed-limits.routes.hopping-unavailable-description'
                                                  )
                                        }
                                        disabled={routeHoppingOptions.length === 0}
                                        label={t('speed-limits.hopping.title')}
                                        onChange={setPortHoppingConfigUuid}
                                        placeholder={t('speed-limits.routes.canonical-port-only')}
                                        value={portHoppingConfigUuid}
                                    />
                                    {isSingBoxHy2Inbound && routeHoppingOptions.length === 0 && (
                                        <Button
                                            leftSection={<TbBolt size={15} />}
                                            loading={createHopping.isPending}
                                            onClick={() => void quickCreateDefaultHoppingPool()}
                                            size="xs"
                                            variant="light"
                                        >
                                            {t('speed-limits.hopping.quick-create-default')}
                                        </Button>
                                    )}
                                </Stack>
                            )}

                            <NumberInput
                                disabled={routeUsers.length > 1}
                                label={t('speed-limits.fields.external-port')}
                                max={65535}
                                min={1}
                                onChange={setExternalPort}
                                placeholder={t('speed-limits.routes.automatic-port')}
                                value={externalPort}
                            />
                        </Stack>
                    </Fieldset>
                    {routeResults.length > 0 && (
                        <Stack aria-live="polite" gap="xs" role="status">
                            <Text fw={600} size="sm">
                                {t('speed-limits.batch.progress', {
                                    completed: routeSuccessCount + routeFailureCount,
                                    total: routeResults.length,
                                    success: routeSuccessCount,
                                    failed: routeFailureCount
                                })}
                            </Text>
                            <Progress
                                aria-label={t('speed-limits.batch.progress-label')}
                                value={
                                    ((routeSuccessCount + routeFailureCount) /
                                        routeResults.length) *
                                    100
                                }
                            />
                            <ScrollArea.Autosize mah={240}>
                                <Stack gap="xs">
                                    {routeResults.map((result) => (
                                        <div key={result.value}>
                                            <Group gap="xs" justify="space-between">
                                                <Text
                                                    size="sm"
                                                    style={{ overflowWrap: 'anywhere' }}
                                                >
                                                    {result.label}
                                                </Text>
                                                <Badge
                                                    color={
                                                        result.status === 'success'
                                                            ? 'teal'
                                                            : result.status === 'failed'
                                                              ? 'red'
                                                              : 'gray'
                                                    }
                                                >
                                                    {result.status === 'success'
                                                        ? t('speed-limits.batch.success', {
                                                              port: result.externalPort
                                                          })
                                                        : result.status === 'failed'
                                                          ? t('speed-limits.batch.failed')
                                                          : result.status === 'creating'
                                                            ? t('speed-limits.batch.creating')
                                                            : t('speed-limits.batch.pending')}
                                                </Badge>
                                            </Group>
                                            {result.status === 'failed' && (
                                                <Text c="red" size="xs">
                                                    {t(resolveErrorMessageKey(result.error))}
                                                </Text>
                                            )}
                                        </div>
                                    ))}
                                </Stack>
                            </ScrollArea.Autosize>
                            {!creatingRoutes && routeFailureCount > 0 && (
                                <Alert color="orange">{t('speed-limits.batch.retry-hint')}</Alert>
                            )}
                        </Stack>
                    )}
                    <Button
                        disabled={!routeFormReady || creatingRoutes}
                        loading={creatingRoutes}
                        onClick={saveRoute}
                    >
                        {routeUsers.length > 1
                            ? t('speed-limits.batch.create', { count: routeUsers.length })
                            : t('speed-limits.routes.create-and-verify')}
                    </Button>
                    {routeResults.length > 0 && !creatingRoutes && (
                        <Button onClick={routeModal.close} variant="default">
                            {t('speed-limits.batch.done')}
                        </Button>
                    )}
                </Stack>
            </Modal>

            <Modal
                onClose={hoppingModal.close}
                opened={hoppingModalOpened}
                size="lg"
                title={
                    editingHopping
                        ? t('speed-limits.hopping.edit')
                        : t('speed-limits.hopping.create')
                }
            >
                <Stack>
                    <Select
                        data={hoppingInboundOptions}
                        description={t('speed-limits.hopping.eligible-description')}
                        disabled={editingHopping !== null}
                        label={t('speed-limits.hopping.inbound')}
                        onChange={setHoppingInboundUuid}
                        required
                        searchable
                        value={hoppingInboundUuid}
                    />
                    <SimpleGrid cols={{ base: 1, sm: 2 }}>
                        <NumberInput
                            allowDecimal={false}
                            label={t('speed-limits.hopping.pool-start')}
                            max={65_535}
                            min={1}
                            onChange={setPoolStart}
                            value={poolStart}
                        />
                        <NumberInput
                            allowDecimal={false}
                            label={t('speed-limits.hopping.pool-end')}
                            max={65_535}
                            min={1}
                            onChange={setPoolEnd}
                            value={poolEnd}
                        />
                        <NumberInput
                            allowDecimal={false}
                            description={t('speed-limits.hopping.ports-per-user-description')}
                            label={t('speed-limits.hopping.ports-per-user')}
                            max={1_024}
                            min={2}
                            onChange={setPortsPerUser}
                            value={portsPerUser}
                        />
                        <NumberInput
                            allowDecimal={false}
                            description={t('speed-limits.hopping.interval-description')}
                            label={t('speed-limits.hopping.interval')}
                            max={86_400}
                            min={1}
                            onChange={setHopIntervalSeconds}
                            value={hopIntervalSeconds}
                        />
                    </SimpleGrid>
                    <Switch
                        checked={hoppingEnabled}
                        label={t('speed-limits.common.enabled')}
                        onChange={(event) => setHoppingEnabled(event.currentTarget.checked)}
                    />
                    <Button
                        disabled={!hoppingInboundUuid}
                        loading={createHopping.isPending || updateHopping.isPending}
                        onClick={saveHopping}
                    >
                        {t('speed-limits.hopping.save-and-validate')}
                    </Button>
                </Stack>
            </Modal>
        </Page>
    )
}
