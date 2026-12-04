import {
    ActionIcon,
    Badge,
    Button,
    Group,
    Paper,
    Select,
    Stack,
    Switch,
    Text,
    Tooltip
} from '@mantine/core'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TbExternalLink, TbGauge, TbTrash } from 'react-icons/tb'
import { useNavigate } from 'react-router'

import {
    type UserRoute,
    useDeleteUserRoute,
    useGetConfigProfiles,
    useGetHosts,
    useGetNodes,
    useGetPortHoppingConfigs,
    useGetSpeedLimits,
    useGetUserRoutes,
    useUpdateUserRoute
} from '@shared/api/hooks'
import { ROUTES } from '@shared/constants'
import { BaseOverlayHeader } from '@shared/ui/overlays/base-overlay-header'
import { SectionCard } from '@shared/ui/section-card'

import { EditUserRouteModal } from './edit-user-route-modal'

interface UserRoutesSummaryCardProps {
    userId: number
    username: string
}

export function UserRoutesSummaryCard({ userId, username }: UserRoutesSummaryCardProps) {
    const { t } = useTranslation()
    const navigate = useNavigate()
    const { data: routes } = useGetUserRoutes()
    const { data: speedLimits } = useGetSpeedLimits()
    const { data: hoppingConfigs } = useGetPortHoppingConfigs()
    const { data: nodes } = useGetNodes()
    const { data: hosts } = useGetHosts()
    const { data: profilesResponse } = useGetConfigProfiles()
    const updateRoute = useUpdateUserRoute()
    const deleteRoute = useDeleteUserRoute()
    const [editingRoute, setEditingRoute] = useState<UserRoute | null>(null)

    const userRoutes = useMemo(
        () => (routes ?? []).filter((route) => route.userId === userId),
        [routes, userId]
    )
    const nodeMap = useMemo(
        () => new Map(nodes?.map((node) => [node.uuid, node.name]) ?? []),
        [nodes]
    )
    const hostMap = useMemo(
        () => new Map(hosts?.map((host) => [host.uuid, host.remark]) ?? []),
        [hosts]
    )
    const editingInbound = profilesResponse?.configProfiles
        .flatMap((profile) => profile.inbounds)
        .find((inbound) => inbound.uuid === editingRoute?.configProfileInboundUuid)

    return (
        <>
            <SectionCard.Root>
                <SectionCard.Section>
                    <Group justify="space-between" wrap="nowrap">
                        <BaseOverlayHeader
                            iconColor="teal"
                            IconComponent={TbGauge}
                            iconSize={18}
                            iconVariant="soft"
                            title={t('speed-limits.user-card.title')}
                            titleOrder={5}
                        />
                        <Button
                            onClick={() =>
                                navigate(
                                    `${ROUTES.DASHBOARD.MANAGEMENT.SPEED_LIMITS}?q=${encodeURIComponent(username)}`
                                )
                            }
                            rightSection={<TbExternalLink size={14} />}
                            size="xs"
                            variant="light"
                        >
                            {t('speed-limits.user-card.manage')}
                        </Button>
                    </Group>
                </SectionCard.Section>
                <SectionCard.Section>
                    {userRoutes.length === 0 ? (
                        <Text c="dimmed" size="sm">
                            {t('speed-limits.user-card.empty')}
                        </Text>
                    ) : (
                        <Stack gap="xs">
                            {userRoutes.map((route) => (
                                <Paper key={route.uuid} p="xs" radius="md" withBorder>
                                    <Stack gap={6}>
                                        <Group justify="space-between" wrap="nowrap">
                                            <Group gap="xs" wrap="wrap">
                                                <Text fw={600} size="sm">
                                                    {nodeMap.get(route.nodeUuid) ?? route.nodeUuid}
                                                </Text>
                                                <Text c="dimmed" ff="monospace" size="xs">
                                                    :{route.externalPort}/{route.network}
                                                </Text>
                                                {route.hopStartPort !== null &&
                                                    route.hopEndPort !== null && (
                                                        <Badge
                                                            color="violet"
                                                            size="xs"
                                                            variant="light"
                                                        >
                                                            HY2 {route.hopStartPort}–
                                                            {route.hopEndPort}
                                                        </Badge>
                                                    )}
                                            </Group>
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
                                                size="xs"
                                            />
                                        </Group>
                                        <Group justify="space-between" wrap="nowrap">
                                            <Select
                                                allowDeselect
                                                data={[
                                                    {
                                                        label: t('speed-limits.common.unlimited'),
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
                                                style={{ flex: 1 }}
                                                value={route.speedLimitUuid ?? ''}
                                            />
                                            <Group gap={4} wrap="nowrap">
                                                <Button
                                                    onClick={() => setEditingRoute(route)}
                                                    size="xs"
                                                    variant="subtle"
                                                >
                                                    {t('common.action.edit')}
                                                </Button>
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
                                                        size="sm"
                                                        variant="subtle"
                                                    >
                                                        <TbTrash size={14} />
                                                    </ActionIcon>
                                                </Tooltip>
                                            </Group>
                                        </Group>
                                    </Stack>
                                </Paper>
                            ))}
                        </Stack>
                    )}
                </SectionCard.Section>
            </SectionCard.Root>

            {editingRoute && (
                <EditUserRouteModal
                    context={{
                        user: username,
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
        </>
    )
}
