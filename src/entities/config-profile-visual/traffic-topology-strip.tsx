import type { VisualDocument } from './types.ts'

import {
    Badge,
    Box,
    Card,
    Group,
    Paper,
    SimpleGrid,
    Stack,
    Text,
    UnstyledButton
} from '@mantine/core'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TbArrowRight, TbChevronDown, TbChevronUp, TbNetwork } from 'react-icons/tb'

import { getRuleTarget } from './routing.ts'

export type VisualTabKey = 'inbounds' | 'outbounds' | 'routing' | 'dns' | 'advanced'

interface TrafficTopologyStripProps {
    document: VisualDocument
    onNavigateTab: (tab: VisualTabKey) => void
}

type SelectedItem =
    | { kind: 'inbound'; tag: string }
    | { kind: 'rule'; index: number }
    | { kind: 'outbound'; tag: string }
    | null

const isLoopback = (listen?: string) => listen === '127.0.0.1' || listen === '::1'

export function TrafficTopologyStrip({ document, onNavigateTab }: TrafficTopologyStripProps) {
    const { t } = useTranslation()
    const [opened, setOpened] = useState(true)
    const [selected, setSelected] = useState<SelectedItem>(null)

    const { inboundRefCount, outboundRefCount, highlightedInbounds, highlightedRules, highlightedOutbounds } =
        useMemo(() => {
            const inCount = new Map<string, number>()
            const outCount = new Map<string, number>()

            for (const rule of document.routingDetails) {
                for (const tag of rule.inboundTags) {
                    inCount.set(tag, (inCount.get(tag) ?? 0) + 1)
                }
                const target = getRuleTarget(rule)
                if (target && target !== '—') {
                    outCount.set(target, (outCount.get(target) ?? 0) + 1)
                }
            }

            const hiIn = new Set<string>()
            const hiRules = new Set<number>()
            const hiOut = new Set<string>()

            if (selected?.kind === 'inbound') {
                hiIn.add(selected.tag)
                for (const rule of document.routingDetails) {
                    if (rule.inboundTags.includes(selected.tag)) {
                        hiRules.add(rule.index)
                        const target = getRuleTarget(rule)
                        if (target && target !== '—') hiOut.add(target)
                    }
                }
            } else if (selected?.kind === 'rule') {
                const rule = document.routingDetails.find((r) => r.index === selected.index)
                if (rule) {
                    hiRules.add(rule.index)
                    rule.inboundTags.forEach((tag) => hiIn.add(tag))
                    const target = getRuleTarget(rule)
                    if (target && target !== '—') hiOut.add(target)
                }
            } else if (selected?.kind === 'outbound') {
                hiOut.add(selected.tag)
                for (const rule of document.routingDetails) {
                    const target = getRuleTarget(rule)
                    if (target === selected.tag) {
                        hiRules.add(rule.index)
                        rule.inboundTags.forEach((tag) => hiIn.add(tag))
                    }
                }
            }

            return {
                inboundRefCount: inCount,
                outboundRefCount: outCount,
                highlightedInbounds: hiIn,
                highlightedRules: hiRules,
                highlightedOutbounds: hiOut
            }
        }, [document.routingDetails, selected])

    const idleOutboundsCount = useMemo(
        () =>
            document.outboundDetails.filter((outbound, index) => {
                if (index === 0) return false
                if (['direct', 'freedom', 'block', 'blackhole'].includes(outbound.protocol ?? '')) {
                    return false
                }
                return (outboundRefCount.get(outbound.tag) ?? 0) === 0
            }).length,
        [document.outboundDetails, outboundRefCount]
    )

    const toggleSelect = (item: SelectedItem) => {
        if (
            selected &&
            item &&
            selected.kind === item.kind &&
            ((selected.kind === 'rule' && item.kind === 'rule' && selected.index === item.index) ||
                (selected.kind !== 'rule' && item.kind !== 'rule' && selected.tag === item.tag))
        ) {
            setSelected(null)
            return
        }
        setSelected(item)
    }

    const hasSelection = selected !== null

    return (
        <Card padding="sm" radius="md" withBorder>
            <Group justify="space-between" wrap="nowrap">
                <UnstyledButton onClick={() => setOpened((v) => !v)} style={{ flex: 1 }}>
                    <Group gap="xs">
                        <TbNetwork size={18} />
                        <Text fw={600} size="sm">
                            {t('visual-config-builder.topology.title')}
                        </Text>
                        <Badge color={document.coreType === 'xray' ? 'blue' : 'grape'} size="sm" variant="light">
                            {document.coreType === 'xray' ? 'Xray' : 'sing-box'}
                        </Badge>
                        <Badge color="teal" size="sm" variant="light">
                            {document.inboundDetails.length} {t('visual-config-builder.inbounds')}
                        </Badge>
                        <Badge color="cyan" size="sm" variant="light">
                            {document.routingDetails.length}{' '}
                            {t('visual-config-builder.routing-rules')}
                        </Badge>
                        <Badge color="indigo" size="sm" variant="light">
                            {document.outboundDetails.length} {t('visual-config-builder.outbounds')}
                        </Badge>
                        {idleOutboundsCount > 0 && (
                            <Badge color="gray" size="sm" variant="outline">
                                {t('visual-config-builder.topology.idle-outbounds', {
                                    count: idleOutboundsCount
                                })}
                            </Badge>
                        )}
                    </Group>
                </UnstyledButton>
                <Group gap="xs" wrap="nowrap">
                    {hasSelection && (
                        <Badge
                            color="gray"
                            onClick={() => setSelected(null)}
                            size="sm"
                            style={{ cursor: 'pointer' }}
                            variant="outline"
                        >
                            {t('visual-config-builder.topology.clear-highlight')}
                        </Badge>
                    )}
                    <UnstyledButton
                        aria-label={opened ? 'Collapse' : 'Expand'}
                        onClick={() => setOpened((v) => !v)}
                    >
                        {opened ? <TbChevronUp size={16} /> : <TbChevronDown size={16} />}
                    </UnstyledButton>
                </Group>
            </Group>

            {opened && (
                <Box>
                    <Text c="dimmed" mt={4} size="xs">
                    {t('visual-config-builder.topology.hint')}
                </Text>
                <SimpleGrid cols={{ base: 1, md: 3 }} mt="xs" spacing="sm">
                    <Stack gap={6}>
                        <Group justify="space-between">
                            <Text c="dimmed" fw={600} size="xs">
                                {t('visual-config-builder.inbounds')}
                            </Text>
                            <Text
                                c="teal"
                                onClick={() => onNavigateTab('inbounds')}
                                size="xs"
                                style={{ cursor: 'pointer' }}
                            >
                                {t('visual-config-builder.topology.manage')}
                            </Text>
                        </Group>
                        {document.inboundDetails.length === 0 ? (
                            <Text c="dimmed" size="xs">
                                {t('visual-config-builder.none')}
                            </Text>
                        ) : (
                            document.inboundDetails.map((inbound) => {
                                const active = highlightedInbounds.has(inbound.tag)
                                const dimmed = hasSelection && !active
                                const listen =
                                    typeof inbound.raw.listen === 'string'
                                        ? inbound.raw.listen
                                        : '0.0.0.0'
                                const refCount = inboundRefCount.get(inbound.tag) ?? 0
                                return (
                                    <Paper
                                        key={`${inbound.index}-${inbound.tag}`}
                                        onClick={() =>
                                            toggleSelect({ kind: 'inbound', tag: inbound.tag })
                                        }
                                        p="xs"
                                        radius="sm"
                                        style={{
                                            cursor: 'pointer',
                                            opacity: dimmed ? 0.4 : 1,
                                            borderColor: active
                                                ? 'var(--mantine-color-teal-5)'
                                                : undefined,
                                            backgroundColor: active
                                                ? 'rgba(45, 212, 191, 0.08)'
                                                : undefined
                                        }}
                                        withBorder
                                    >
                                        <Group justify="space-between" wrap="nowrap">
                                            <Text fw={600} size="xs" truncate>
                                                {inbound.tag}
                                            </Text>
                                            <Badge
                                                color={isLoopback(listen) ? 'violet' : 'teal'}
                                                size="xs"
                                                variant="light"
                                            >
                                                {isLoopback(listen)
                                                    ? t('visual-config-builder.topology.loopback')
                                                    : t('visual-config-builder.topology.public')}
                                            </Badge>
                                        </Group>
                                        <Group gap={6} mt={4}>
                                            <Text c="dimmed" ff="monospace" size="xs">
                                                {inbound.protocol ?? '—'}:{inbound.port ?? '—'}
                                            </Text>
                                            {refCount > 0 && (
                                                <Badge color="cyan" size="xs" variant="dot">
                                                    {refCount} {t('visual-config-builder.topology.rules')}
                                                </Badge>
                                            )}
                                        </Group>
                                    </Paper>
                                )
                            })
                        )}
                    </Stack>

                    <Stack gap={6}>
                        <Group justify="space-between">
                            <Text c="dimmed" fw={600} size="xs">
                                {t('visual-config-builder.routing-rules')}
                            </Text>
                            <Text
                                c="teal"
                                onClick={() => onNavigateTab('routing')}
                                size="xs"
                                style={{ cursor: 'pointer' }}
                            >
                                {t('visual-config-builder.topology.manage')}
                            </Text>
                        </Group>
                        {document.routingDetails.length === 0 ? (
                            <Text c="dimmed" size="xs">
                                {t('visual-config-builder.topology.default-outbound-only')}
                            </Text>
                        ) : (
                            document.routingDetails.slice(0, 8).map((rule) => {
                                const active = highlightedRules.has(rule.index)
                                const dimmed = hasSelection && !active
                                const target = getRuleTarget(rule)
                                return (
                                    <Paper
                                        key={rule.index}
                                        onClick={() =>
                                            toggleSelect({ kind: 'rule', index: rule.index })
                                        }
                                        p="xs"
                                        radius="sm"
                                        style={{
                                            cursor: 'pointer',
                                            opacity: dimmed ? 0.4 : 1,
                                            borderColor: active
                                                ? 'var(--mantine-color-cyan-5)'
                                                : undefined,
                                            backgroundColor: active
                                                ? 'rgba(34, 211, 238, 0.08)'
                                                : undefined
                                        }}
                                        withBorder
                                    >
                                        <Group gap={6} justify="space-between" wrap="nowrap">
                                            <Text fw={600} size="xs" truncate>
                                                #{rule.index + 1}{' '}
                                                {rule.ruleTag ||
                                                    (rule.inboundTags.length > 0
                                                        ? rule.inboundTags.join(', ')
                                                        : rule.summary)}
                                            </Text>
                                            <Group gap={4} style={{ flexShrink: 0 }} wrap="nowrap">
                                                <TbArrowRight size={12} />
                                                <Badge color="indigo" size="xs" variant="light">
                                                    {target}
                                                </Badge>
                                            </Group>
                                        </Group>
                                        <Text c="dimmed" mt={2} size="xs" truncate>
                                            {rule.summary}
                                        </Text>
                                    </Paper>
                                )
                            })
                        )}
                        {document.routingDetails.length > 8 && (
                            <Text
                                c="dimmed"
                                onClick={() => onNavigateTab('routing')}
                                size="xs"
                                style={{ cursor: 'pointer' }}
                            >
                                +{document.routingDetails.length - 8}{' '}
                                {t('visual-config-builder.topology.more')}
                            </Text>
                        )}
                    </Stack>

                    <Stack gap={6}>
                        <Group justify="space-between">
                            <Text c="dimmed" fw={600} size="xs">
                                {t('visual-config-builder.outbounds')}
                            </Text>
                            <Text
                                c="teal"
                                onClick={() => onNavigateTab('outbounds')}
                                size="xs"
                                style={{ cursor: 'pointer' }}
                            >
                                {t('visual-config-builder.topology.manage')}
                            </Text>
                        </Group>
                        {document.outboundDetails.length === 0 ? (
                            <Text c="dimmed" size="xs">
                                {t('visual-config-builder.none')}
                            </Text>
                        ) : (
                            document.outboundDetails.map((outbound, index) => {
                                const active = highlightedOutbounds.has(outbound.tag)
                                const dimmed = hasSelection && !active
                                const refCount = outboundRefCount.get(outbound.tag) ?? 0
                                const isDefault = index === 0
                                return (
                                    <Paper
                                        key={`${outbound.index}-${outbound.tag}`}
                                        onClick={() =>
                                            toggleSelect({ kind: 'outbound', tag: outbound.tag })
                                        }
                                        p="xs"
                                        radius="sm"
                                        style={{
                                            cursor: 'pointer',
                                            opacity: dimmed ? 0.4 : 1,
                                            borderColor: active
                                                ? 'var(--mantine-color-indigo-5)'
                                                : undefined,
                                            backgroundColor: active
                                                ? 'rgba(99, 102, 241, 0.08)'
                                                : undefined
                                        }}
                                        withBorder
                                    >
                                        <Group justify="space-between" wrap="nowrap">
                                            <Text fw={600} size="xs" truncate>
                                                {outbound.tag}
                                            </Text>
                                            <Badge
                                                color={
                                                    isDefault
                                                        ? 'blue'
                                                        : refCount > 0
                                                          ? 'teal'
                                                          : 'gray'
                                                }
                                                size="xs"
                                                variant="light"
                                            >
                                                {isDefault
                                                    ? t('visual-config-builder.topology.default')
                                                    : refCount > 0
                                                      ? t('visual-config-builder.topology.in-use', {
                                                            count: refCount
                                                        })
                                                      : t('visual-config-builder.topology.idle')}
                                            </Badge>
                                        </Group>
                                        <Text c="dimmed" ff="monospace" mt={2} size="xs" truncate>
                                            {outbound.protocol ?? '—'}
                                            {outbound.server
                                                ? ` · ${outbound.server}${outbound.port ? `:${outbound.port}` : ''}`
                                                : ''}
                                        </Text>
                                    </Paper>
                                )
                            })
                        )}
                    </Stack>
                </SimpleGrid>
                </Box>
            )}
        </Card>
    )
}
