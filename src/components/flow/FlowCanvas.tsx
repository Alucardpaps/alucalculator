import React, { useCallback, useState, useEffect, useRef } from 'react';
import ReactFlow, {
    Background,
    Controls,
    MiniMap,
    NodeTypes,
    Panel,
    ReactFlowProvider,
    useReactFlow,
    BackgroundVariant,
    ConnectionMode,
    SelectionMode,
    type Connection,
    type Node,
    type OnConnectStartParams,
} from 'reactflow';
import 'reactflow/dist/style.css';
import { useFlowStore, type EngineeringNodeData } from '@/store/flowStore';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { useShallow } from 'zustand/react/shallow';
import styles from './FlowCanvas.module.css';
import { getSchema } from '@/flow/nodes/Registry';
import { findPort } from '@/flow/core/ports';
import { evaluateCheck } from '@/flow/core/nodeInsight';
import { decodeShareHash, readShareHash } from '@/flow/core/graphSerialization';
import type { EngineeringNodeSchema } from '@/flow/types/core';

// Custom Nodes
import CalculatorNode from '@/components/nodes/CalculatorNode';
import MediaNode from '@/components/nodes/MediaNode';
import NoteNode from '@/components/nodes/NoteNode';
import NotebookNode from '@/components/nodes/NotebookNode';
import VisualizerNode from '@/components/nodes/VisualizerNode';
import StandardCalculatorNode from '@/components/nodes/StandardCalculatorNode';
import NestingNode from '@/components/nodes/NestingNode';
import ProfileNode from '@/components/nodes/mech/ProfileNode';
import CostNode from '@/components/nodes/finance/CostNode';
import CoPilotNode from '@/components/nodes/ai/CoPilotNode';
import EngineeringNode from '@/components/nodes/EngineeringNode';
import WhatIfNode from '@/components/nodes/WhatIfNode';
import GroupNode from '@/components/nodes/GroupNode';
import { DrawingCanvas } from '@/components/flow/DrawingCanvas';
import { FlowVariableManager } from './FlowVariableManager';
import { FlowToolbar } from './FlowToolbar';
import { TopNodeRibbon } from './TopNodeRibbon';
import { QuickAddModal } from './QuickAddModal';
import { NodeInspector } from './NodeInspector';
import { NodeLibrary } from './NodeLibrary';
import { NodeSearchPopover, type PortFilter } from './NodeSearchPopover';
import { WorkbenchBar, useWorkbenchActions } from './WorkbenchBar';
import { FlowToast, ShortcutHelp, EmptyState } from './FlowOverlays';
import './flowHost';
import { FlowProbe, type ProbeTarget } from './FlowProbe';
import type { StoredFlow } from '@/lib/flow/flowLibraryStorage';

const nodeTypes: NodeTypes = {
    calculator: CalculatorNode,
    media: MediaNode,
    note: NoteNode,
    notebook: NotebookNode,
    visualizer: VisualizerNode,
    'standard-calculator': StandardCalculatorNode,
    nesting: NestingNode,
    engineering: EngineeringNode,
    profile: ProfileNode,
    cost: CostNode,
    'ai-copilot': CoPilotNode,
    whatif: WhatIfNode,
    group: GroupNode,
};

const snapGrid: [number, number] = [20, 20];
const DELETE_KEYS = ['Delete', 'Backspace'];
const MULTI_KEYS = ['Control', 'Meta', 'Shift'];

function isTyping(target: EventTarget | null): boolean {
    const el = target as HTMLElement | null;
    return Boolean(el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable));
}

function minimapClass(node: Node): string {
    if (node.type === 'group') return 'mm-group';
    if (node.data?.type !== 'engineering') return '';
    const d = node.data as EngineeringNodeData;
    const schema = getSchema(d.schemaId);
    if (!schema) return '';
    if (d.executionErrors?.length) return 'mm-fail';
    const c = evaluateCheck(schema, d as unknown as Record<string, unknown>, d.outputs);
    if (c) return `mm-${c.state}`;
    return schema.category === 'input' ? 'mm-input' : '';
}

const FlowCanvasContent = () => {
    const { nodes, edges, onNodesChange, onEdgesChange, onConnect, addEngineeringNode, validateConnection, setSelectedNode } = useFlowStore(
        useShallow((state) => ({
            nodes: state.nodes,
            edges: state.edges,
            onNodesChange: state.onNodesChange,
            onEdgesChange: state.onEdgesChange,
            onConnect: state.onConnect,
            addEngineeringNode: state.addEngineeringNode,
            validateConnection: state.validateConnection,
            setSelectedNode: state.setSelectedNode,
        })),
    );
    const computeTick = useFlowStore((s) => s.computeTick);
    const rf = useReactFlow();
    const language = useI18nStore((s) => s.language);
    const actions = useWorkbenchActions();

    const [legacyQuickAdd, setLegacyQuickAdd] = useState(false);
    const [search, setSearch] = useState<{ screen: { x: number; y: number }; flow: { x: number; y: number }; filter: PortFilter | null } | null>(null);
    const [showInspector, setShowInspector] = useState(false);
    const [showLibrary, setShowLibrary] = useState(() => (typeof window !== 'undefined' ? window.innerWidth >= 1280 : true));
    const [helpOpen, setHelpOpen] = useState(false);
    const [computing, setComputing] = useState(false);
    const [probe, setProbe] = useState<ProbeTarget | null>(null);
    const pointer = useRef({ x: 0, y: 0 });
    const connectStart = useRef<OnConnectStartParams | null>(null);
    const connectedOk = useRef(false);

    const selectedNodeId = useFlowStore((s) => s.selectedNodeId);
    useEffect(() => {
        if (selectedNodeId) setShowInspector(true);
    }, [selectedNodeId]);

    // Brief animated flow on edges after each recompute.
    useEffect(() => {
        if (!computeTick) return;
        setComputing(true);
        const t = setTimeout(() => setComputing(false), 650);
        return () => clearTimeout(t);
    }, [computeTick]);

    // Share link: #flow=<deflated graph>
    useEffect(() => {
        const payload = readShareHash(window.location.hash);
        if (!payload) return;
        const res = decodeShareHash(payload);
        if (res.ok) {
            useFlowStore.getState().loadGraphFile(res.file);
            useFlowStore.getState().notify('ok', t12(language, `Loaded shared flow “${res.file.name}”.`, `Paylaşılan akış yüklendi: “${res.file.name}”.`));
            setTimeout(() => rf.fitView({ padding: 0.15 }), 120);
        } else {
            useFlowStore.getState().notify('error', res.error);
        }
        // Deferred: the App Router may re-write the URL during hydration.
        setTimeout(() => window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search), 600);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const openSearchAt = useCallback(
        (screen: { x: number; y: number }, filter: PortFilter | null = null) => {
            setSearch({ screen, flow: rf.screenToFlowPosition(screen), filter });
        },
        [rf],
    );

    const addAtCenter = useCallback(
        (schemaId: string) => {
            const el = document.querySelector('.react-flow');
            const r = el?.getBoundingClientRect();
            const center = r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : { x: window.innerWidth / 2, y: window.innerHeight / 2 };
            const p = rf.screenToFlowPosition(center);
            const id = addEngineeringNode(schemaId, { x: p.x - 150 + Math.random() * 40, y: p.y - 80 + Math.random() * 40 });
            setSelectedNode(id);
            useFlowStore.getState().executeGraph();
        },
        [rf, addEngineeringNode, setSelectedNode],
    );

    const insertBlock = useCallback(
        (block: StoredFlow) => {
            const el = document.querySelector('.react-flow')?.getBoundingClientRect();
            const p = rf.screenToFlowPosition(el ? { x: el.left + 80, y: el.top + 80 } : { x: 300, y: 200 });
            useFlowStore.getState().insertSubgraph(block.file as never, p);
        },
        [rf],
    );

    const pickFromSearch = useCallback(
        (schema: EngineeringNodeSchema, matchedPortId?: string) => {
            if (!search) return;
            const f = search.filter;
            const pos = f?.direction === 'from-input' ? { x: search.flow.x - 320, y: search.flow.y - 40 } : { x: search.flow.x + 10, y: search.flow.y - 40 };
            const id = addEngineeringNode(schema.id, pos);
            if (f && matchedPortId) {
                const conn: Connection =
                    f.direction === 'from-output'
                        ? { source: f.nodeId, sourceHandle: f.handleId, target: id, targetHandle: matchedPortId }
                        : { source: id, sourceHandle: matchedPortId, target: f.nodeId, targetHandle: f.handleId };
                useFlowStore.getState().addEdge(conn);
            } else {
                useFlowStore.getState().executeGraph();
            }
            setSelectedNode(id);
            setSearch(null);
        },
        [search, addEngineeringNode, setSelectedNode],
    );

    // ── Connecting: highlight compatible ports, explain refusals, drop on pane → quick add
    const onConnectStart = useCallback((_e: React.MouseEvent | React.TouchEvent, params: OnConnectStartParams) => {
        connectStart.current = params;
        connectedOk.current = false;
        const node = useFlowStore.getState().nodes.find((n) => n.id === params.nodeId);
        let portType: string | undefined;
        if (node?.data.type === 'engineering') {
            const schema = getSchema((node.data as EngineeringNodeData).schemaId);
            portType = findPort(schema, params.handleId, params.handleType === 'source' ? 'output' : 'input')?.type;
        }
        if (params.nodeId && params.handleId && params.handleType) {
            useFlowStore.getState().setConnecting({ nodeId: params.nodeId, handleId: params.handleId, handleType: params.handleType, portType });
        }
    }, []);

    const handleConnect = useCallback(
        (c: Connection) => {
            connectedOk.current = true;
            onConnect(c);
        },
        [onConnect],
    );

    const onConnectEnd = useCallback(
        (event: MouseEvent | TouchEvent) => {
            const start = connectStart.current;
            const connecting = useFlowStore.getState().connecting;
            useFlowStore.getState().setConnecting(null);
            connectStart.current = null;
            if (!start || connectedOk.current) return;
            const target = event.target as HTMLElement | null;
            const point = 'changedTouches' in event ? event.changedTouches[0] : (event as MouseEvent);
            const handleEl = target?.closest?.('.react-flow__handle') as HTMLElement | null;
            if (handleEl) {
                // Dropped on a port that refused: say why.
                const otherNode = handleEl.getAttribute('data-nodeid');
                const otherHandle = handleEl.getAttribute('data-handleid');
                if (!otherNode || !otherHandle) return;
                const conn: Connection =
                    start.handleType === 'source'
                        ? { source: start.nodeId, sourceHandle: start.handleId, target: otherNode, targetHandle: otherHandle }
                        : { source: otherNode, sourceHandle: otherHandle, target: start.nodeId, targetHandle: start.handleId };
                const v = validateConnection(conn);
                if (!v.valid) {
                    const conv = v.converter ? getSchema(v.converter)?.title : undefined;
                    useFlowStore.getState().notify('warn', `${v.error ?? 'Connection refused.'}${conv ? ` → ${conv}` : ''}`);
                }
                return;
            }
            if (target?.classList.contains('react-flow__pane') && connecting?.portType && start.nodeId && start.handleId) {
                openSearchAt(
                    { x: point.clientX, y: point.clientY },
                    {
                        portType: connecting.portType as PortFilter['portType'],
                        direction: start.handleType === 'source' ? 'from-output' : 'from-input',
                        nodeId: start.nodeId,
                        handleId: start.handleId,
                    },
                );
            }
        },
        [validateConnection, openSearchAt],
    );

    const isValidConnection = useCallback((connection: Connection) => validateConnection(connection).valid, [validateConnection]);

    // ── Keyboard shortcuts
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (isTyping(e.target) || search || helpOpen && e.key !== 'Escape' && e.key !== '?') return;
            const mod = e.ctrlKey || e.metaKey;
            const s = useFlowStore.getState();
            const k = e.key.toLowerCase();
            if (mod && k === 'z' && !e.shiftKey) { e.preventDefault(); s.undo(); return; }
            if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); s.redo(); return; }
            if (mod && k === 'c') { const n = s.copySelection(); if (n) s.notify('info', t12(language, `${n} node(s) copied.`, `${n} düğüm kopyalandı.`)); return; }
            if (mod && k === 'v') { e.preventDefault(); s.pasteClipboard(rf.screenToFlowPosition(pointer.current)); return; }
            if (mod && k === 'd') { e.preventDefault(); s.duplicateSelection(); return; }
            if (mod && k === 'a') { e.preventDefault(); s.selectAll(); return; }
            if (mod && k === 'g') { e.preventDefault(); s.groupSelection(t12(language, 'Group', 'Grup')); return; }
            if (mod && k === 's') { e.preventDefault(); actions.save(); return; }
            if (mod) return;
            if (e.key === '?') { e.preventDefault(); setHelpOpen((v) => !v); return; }
            if (e.key === 'Escape') { setHelpOpen(false); return; }
            if (e.code === 'Space') { e.preventDefault(); openSearchAt(pointer.current); return; }
            if (k === 'f') { actions.fit(); return; }
            if (k === 'z') { actions.zoomSelection(); return; }
            if (k === 'l') { actions.layout(); return; }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [rf, language, search, helpOpen, actions, openSearchAt]);

    const onDragOver = useCallback((event: React.DragEvent) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
    }, []);

    const onDrop = useCallback(
        (event: React.DragEvent) => {
            event.preventDefault();
            const type = event.dataTransfer.getData('application/reactflow');
            const payloadStr = event.dataTransfer.getData('application/payload');
            if (!type) return;
            const position = rf.screenToFlowPosition({ x: event.clientX, y: event.clientY });
            const s = useFlowStore.getState();
            try {
                const payload = payloadStr ? JSON.parse(payloadStr) : {};
                switch (type) {
                    case 'engineering':
                        if (payload.schemaId) {
                            setSelectedNode(s.addEngineeringNode(payload.schemaId, position));
                            s.executeGraph();
                        }
                        break;
                    case 'calculator':
                        if (payload.schemaId) s.addCalculatorNode(payload.schemaId, position);
                        break;
                    case 'standard-calculator':
                        s.addStandardCalculatorNode(position);
                        break;
                    case 'visualizer':
                        if (payload.vizType) s.addVisualizerNode(payload.vizType, position);
                        break;
                    case 'media':
                        if (payload.mediaType && payload.url) s.addMediaNode(payload.mediaType, payload.url, position);
                        break;
                    case 'note':
                        s.addNoteNode(payload.content || 'New Note', position);
                        break;
                    case 'notebook':
                        s.addNotebookNode(payload.content, position);
                        break;
                }
            } catch {
                s.notify('error', t12(language, 'Could not add the dropped item.', 'Bırakılan öğe eklenemedi.'));
            }
        },
        [rf, setSelectedNode, language],
    );

    const openToolbarModal = (name: 'ai' | 'templates') => window.dispatchEvent(new Event(`flow:open-${name}`));

    return (
        <div className="relative flex h-full w-full flex-col overflow-hidden bg-[var(--bg-0)] font-sans text-[var(--ink)]">
            <FlowToolbar
                showPalette={showLibrary}
                onTogglePalette={() => setShowLibrary((v) => !v)}
                showInspector={showInspector}
                onToggleInspector={() => setShowInspector((v) => !v)}
            />
            <TopNodeRibbon onNodeAdded={(nodeId) => setSelectedNode(nodeId)} />
            <FlowVariableManager />

            <div className="relative flex min-h-0 flex-1 overflow-hidden">
                {showLibrary && <NodeLibrary onAdd={addAtCenter} onInsertBlock={insertBlock} onClose={() => setShowLibrary(false)} />}

                <div
                    className={`relative h-full flex-1 ${computing ? styles.computing : ''}`}
                    onMouseMove={(e) => {
                        pointer.current = { x: e.clientX, y: e.clientY };
                    }}
                >
                    <ReactFlow
                        nodes={nodes}
                        edges={edges}
                        onNodesChange={onNodesChange}
                        onEdgesChange={onEdgesChange}
                        onConnect={handleConnect}
                        onConnectStart={onConnectStart}
                        onConnectEnd={onConnectEnd}
                        onNodeClick={(_e, node) => setSelectedNode(node.id)}
                        onPaneClick={() => setSelectedNode(null)}
                        onEdgeMouseEnter={(e, edge) => setProbe({ edgeId: edge.id, x: e.clientX, y: e.clientY })}
                        onEdgeMouseMove={(e, edge) => setProbe({ edgeId: edge.id, x: e.clientX, y: e.clientY })}
                        onEdgeMouseLeave={() => setProbe(null)}
                        onDoubleClick={(e) => {
                            if ((e.target as HTMLElement).classList.contains('react-flow__pane')) openSearchAt({ x: e.clientX, y: e.clientY });
                        }}
                        zoomOnDoubleClick={false}
                        isValidConnection={isValidConnection}
                        nodeTypes={nodeTypes}
                        onError={(code) => {
                            if (code === '002') return;
                        }}
                        connectionMode={ConnectionMode.Strict}
                        deleteKeyCode={DELETE_KEYS}
                        multiSelectionKeyCode={MULTI_KEYS}
                        selectionKeyCode="Shift"
                        selectionMode={SelectionMode.Partial}
                        snapToGrid
                        snapGrid={snapGrid}
                        onlyRenderVisibleElements={nodes.length > 60}
                        minZoom={0.1}
                        fitView
                        fitViewOptions={{ padding: 0.15 }}
                        proOptions={{ hideAttribution: true }}
                        className={styles.flowCanvas}
                        onDragOver={onDragOver}
                        onDrop={onDrop}
                    >
                        <Background gap={20} size={1.2} variant={BackgroundVariant.Dots} />
                        <Panel position="top-left">
                            <WorkbenchBar onHelp={() => setHelpOpen(true)} />
                        </Panel>
                        <Controls showInteractive={false} />
                        <MiniMap pannable zoomable nodeClassName={minimapClass} nodeBorderRadius={3} />
                        <DrawingCanvas />
                    </ReactFlow>

                    {nodes.length === 0 && (
                        <EmptyState
                            onLoadTemplate={(id) => {
                                useFlowStore.getState().loadTemplate(id);
                                setTimeout(() => rf.fitView({ padding: 0.15, duration: 300 }), 80);
                            }}
                            onOpenAi={() => openToolbarModal('ai')}
                            onOpenGallery={() => openToolbarModal('templates')}
                            onQuickAdd={() => {
                                const r = document.querySelector('.react-flow')?.getBoundingClientRect();
                                openSearchAt(r ? { x: r.left + r.width / 2 - 180, y: r.top + 120 } : { x: 400, y: 200 });
                            }}
                        />
                    )}
                    <FlowToast />
                    <FlowProbe target={probe} language={language} />
                    <ShortcutHelp open={helpOpen} onClose={() => setHelpOpen(false)} />
                </div>

                {showInspector && <NodeInspector onClose={() => setShowInspector(false)} />}
            </div>

            <footer className="z-20 flex h-7 shrink-0 select-none items-center justify-between border-t border-[var(--line)] bg-[var(--bg-1)] px-4 font-mono text-[10px] text-[var(--muted)]">
                <span>
                    {nodes.length} {t12(language, 'nodes', 'düğüm')} · {edges.length} {t12(language, 'wires', 'bağlantı')}
                </span>
                <span className="hidden items-center gap-3 md:flex">
                    <span>[{t12(language, 'SPACE', 'BOŞLUK')}] {t12(language, 'Quick add', 'Hızlı ekle')}</span>
                    <span>[Ctrl+Z] {t12(language, 'Undo', 'Geri al')}</span>
                    <span>[L] {t12(language, 'Layout', 'Yerleşim')}</span>
                    <button type="button" onClick={() => setHelpOpen(true)} className="hover:text-[var(--ink)]">[?] {t12(language, 'All shortcuts', 'Tüm kısayollar')}</button>
                </span>
            </footer>

            <NodeSearchPopover
                open={Boolean(search)}
                screen={search?.screen ?? { x: 0, y: 0 }}
                filter={search?.filter}
                onPick={pickFromSearch}
                onAddWhatIf={() => {
                    if (search) useFlowStore.getState().addWhatIfNode(search.flow);
                    setSearch(null);
                }}
                onMore={() => {
                    setSearch(null);
                    setLegacyQuickAdd(true);
                }}
                onClose={() => setSearch(null)}
            />
            <QuickAddModal isOpen={legacyQuickAdd} onClose={() => setLegacyQuickAdd(false)} spawnPosition={search?.flow ?? rf.screenToFlowPosition(pointer.current)} />
        </div>
    );
};

export default function FlowCanvas({ className }: { className?: string }) {
    return (
        <ReactFlowProvider>
            <div className={`${styles.container} ${className ?? ''}`}>
                <FlowCanvasContent />
            </div>
        </ReactFlowProvider>
    );
}
