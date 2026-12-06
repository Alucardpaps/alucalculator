/**
 * AluCAD OS — Flow Editor Store
 * 
 * Zustand store for node-based calculator workflows.
 * Manages nodes, edges, data propagation, and circular dependency detection.
 */

import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
    Node,
    Edge,
    Connection,
    applyNodeChanges,
    applyEdgeChanges,
    NodeChange,
    EdgeChange,
    MarkerType
} from 'reactflow';
import type { CalculatorSchema } from '@/types/calculator-schema';
import { getCalculatorById } from '@/calculators/registry';
import { FlowEngine } from '@/flow/engine/ExecutionEngine';
import { NODE_REGISTRY, getSchema } from '@/flow/nodes/Registry';
import { arePortsCompatible, findPort } from '@/flow/core/ports';
import type { NodeRunStatus } from '@/flow/types/core';
import { getTemplateById } from '@/flow/templates/engineeringTemplates';
import { FLOW_STARTER_TEMPLATES } from '@/flow/templates/starterChains';
import { explainPortConnection } from '@/flow/core/portCompat';
import { createHistory, pushHistory, undoHistory, redoHistory, type History } from '@/flow/core/history';
import { evaluateCheck, edgeTone } from '@/flow/core/nodeInsight';
import { migrateFlowGraph } from '@/flow/core/graphMigrations';
import { parseGraph, serializeGraph, type AluFlowFile } from '@/flow/core/graphSerialization';

// ============================================
// Types
// ============================================

export type FlowNodeType = 'calculator' | 'media' | 'note' | 'notebook' | 'visualizer' | 'standard-calculator' | 'nesting' | 'engineering' | 'whatif' | 'group';

/** Parameter sweep / goal-seek panel node (UI-only; computed on demand from the graph). */
export interface WhatIfNodeData {
    type: 'whatif';
    paramNodeId?: string;
    paramPortId?: string;
    outputNodeId?: string;
    outputPortId?: string;
    from?: number;
    to?: number;
    steps?: number;
    target?: number;
}

/** Collapsible group (subflow) frame. Children carry parentNode = group id. */
export interface GroupNodeData {
    type: 'group';
    title: string;
    collapsed?: boolean;
    expandedSize?: { width: number; height: number };
}

export interface FlowNotice {
    id: number;
    kind: 'info' | 'warn' | 'error' | 'ok';
    text: string;
}

export interface ConnectingState {
    nodeId: string;
    handleId: string;
    handleType: 'source' | 'target';
    portType?: string;
}

interface GraphSnapshot {
    nodes: FlowNode[];
    edges: FlowEdge[];
}

export interface NestingNodeData {
    type: 'nesting';
    title?: string;
}

export interface EngineeringNodeData {
    type: 'engineering';
    schemaId: string;
    nodeVersion?: string;
    outputs?: Record<string, unknown>;
    executionStatus?: NodeRunStatus;
    executionErrors?: string[];
    executionWarnings?: string[];
    executionTimeMs?: number;
    collapsed?: boolean;
}

export type FlowNodeData = CalculatorNodeData | MediaNodeData | NoteNodeData | NotebookNodeData | VisualizerNodeData | StandardCalculatorNodeData | NestingNodeData | EngineeringNodeData | WhatIfNodeData | GroupNodeData;

// ... (in FlowActions interface)

// ... (rest of file)


export interface CalculatorNodeData {
    type: 'calculator';
    schemaId: string;
    schema: CalculatorSchema;
    inputs: Record<string, number>;
    inputFormulas?: Record<string, string>; // Store raw formulas (e.g. "=SafetyFactor")
    outputs: Record<string, number>;
    isComputing?: boolean;
    hasError?: boolean;
}

export interface VisualizerNodeData {
    type: 'visualizer';
    vizType: 'gear' | 'beam' | 'welding' | 'details' | 'chart' | 'profile' | 'box-profile' | '3d-box';
    inputs: Record<string, any>; // Dynamic inputs based on vizType
    title?: string;
}

export interface MediaNodeData {
    type: 'media';
    mediaType: 'youtube' | 'pdf' | 'image' | 'music' | 'excel' | 'word' | 'powerpoint';
    url: string;
    filePath?: string;
    title?: string;
}

export interface NoteNodeData {
    type: 'note';
    content: string;
    color?: string;
}

export interface NotebookNodeData {
    type: 'notebook';
    content: string;
    title?: string;
    color?: string; // Paper color (white, yellow, grid)
}

export interface StandardCalculatorNodeData {
    type: 'standard-calculator';
    expression?: string;
    result?: string;
    outputs?: Record<string, number>;
}



export interface FlowNode extends Node<FlowNodeData> {
    type: FlowNodeType;
}

// FlowEdge is just Edge with specific handle naming convention
export type FlowEdge = Edge & {
    sourceHandle?: string; // output key
    targetHandle?: string; // input key
};

export interface FlowProject {
    id: string;
    name: string;
    nodes: FlowNode[];
    edges: FlowEdge[];
    createdAt: number;
    updatedAt: number;
}

// ============================================
// Store Interface
// ============================================

export interface FlowExecutionSummary {
    success: boolean;
    executionTimeMs: number;
    errorCount: number;
    warningCount: number;
    ranAt: number;
}

interface FlowState {
    nodes: FlowNode[];
    edges: FlowEdge[];
    selectedNodeId: string | null;
    isConnecting: boolean;
    lastExecution: FlowExecutionSummary | null;
    autoRun: boolean;
    history: History<GraphSnapshot>;
    clipboard: GraphSnapshot | null;
    notice: FlowNotice | null;
    connecting: ConnectingState | null;
    /** Bumped on each execution; the canvas animates edges briefly when it changes. */
    computeTick: number;
    flowName: string;
}

interface FlowActions {
    // Node operations
    addCalculatorNode: (schemaId: string, position?: { x: number; y: number }) => string;
    addVisualizerNode: (vizType: VisualizerNodeData['vizType'], position?: { x: number; y: number }) => string;
    addMediaNode: (mediaType: MediaNodeData['mediaType'], url: string, position?: { x: number; y: number }, filePath?: string) => string;
    addNoteNode: (content: string, position?: { x: number; y: number }) => string;
    addNotebookNode: (content?: string, position?: { x: number; y: number }) => string;
    addNestingNode: (position?: { x: number; y: number }) => string;
    addStandardCalculatorNode: (position?: { x: number; y: number }) => string;
    removeNode: (id: string) => void;
    updateNodeData: (id: string, data: Partial<FlowNodeData>) => void;
    updateNodePosition: (id: string, position: { x: number; y: number }) => void;
    setSelectedNode: (id: string | null) => void;
    duplicateNode: (id: string) => string | null;
    addEngineeringNode: (schemaId: string, position?: { x: number; y: number }) => string;
    executeGraph: () => FlowExecutionSummary;

    // Edge operations
    addEdge: (connection: Connection) => boolean;
    removeEdge: (id: string) => void;
    validateConnection: (connection: Connection) => { valid: boolean; error?: string; converter?: string };

    // ReactFlow handlers
    onNodesChange: (changes: NodeChange[]) => void;
    onEdgesChange: (changes: EdgeChange[]) => void;
    onConnect: (connection: Connection) => void;

    // Data propagation
    propagateData: (sourceNodeId: string, freshOutputs?: Record<string, number>) => void;
    updateCalculatorInputs: (nodeId: string, inputs: Record<string, number>) => void;
    updateCalculatorFormula: (nodeId: string, key: string, formula: string | null) => void;
    updateCalculatorOutputs: (nodeId: string, outputs: Record<string, number>) => void;
    updateVisualizerInputs: (nodeId: string, inputs: Record<string, any>) => void;

    // Project operations
    clearFlow: () => void;
    loadFlow: (nodes: FlowNode[], edges: FlowEdge[]) => void;
    toggleAutoRun: () => void;
    loadTemplate: (templateId: string) => void;
    exportProjectJson: () => string;
    importProjectJson: (jsonStr: string) => boolean;

    // Utilities
    getTopologicalOrder: () => string[];
    detectCycle: (newEdge: Connection) => boolean;

    // Workbench (undo, clipboard, layout, notices, files)
    snapshot: () => void;
    undo: () => void;
    redo: () => void;
    copySelection: () => number;
    pasteClipboard: (at?: { x: number; y: number }) => number;
    duplicateSelection: () => number;
    deleteSelection: () => number;
    selectAll: () => void;
    applyPositions: (positions: Record<string, { x: number; y: number }>) => void;
    notify: (kind: FlowNotice['kind'], text: string) => void;
    clearNotice: () => void;
    setConnecting: (c: ConnectingState | null) => void;
    loadGraphFile: (file: AluFlowFile) => void;
    toGraphFile: () => AluFlowFile;
    setFlowName: (name: string) => void;
    addWhatIfNode: (position: { x: number; y: number }, preset?: Partial<WhatIfNodeData>) => string;
    groupSelection: (title?: string) => string | null;
    ungroup: (groupId: string) => void;
    toggleGroupCollapsed: (groupId: string) => void;
    /** Inserts a saved subgraph (block) at a position; returns new node ids. */
    insertSubgraph: (graph: GraphSnapshot, at: { x: number; y: number }) => string[];
}

// ============================================
// Helper Functions
// ============================================

function generateId(): string {
    return `node-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
}

function generateEdgeId(source: string, target: string, sourceHandle: string, targetHandle: string): string {
    return `edge-${source}-${sourceHandle}-${target}-${targetHandle}`;
}

let sessionEngine: FlowEngine | null = null;
let autoRunTimer: ReturnType<typeof setTimeout> | null = null;

function stripEngineeringRuntime(data: FlowNodeData): FlowNodeData {
    if (data.type !== 'engineering') return data;
    const {
        outputs: _outputs,
        executionStatus: _status,
        executionErrors: _errs,
        executionWarnings: _warns,
        executionTimeMs: _ms,
        ...rest
    } = data as EngineeringNodeData;
    return rest as EngineeringNodeData;
}

let lastDataSnapshotAt = 0;
let dragSnapshotTaken = false;
let noticeSeq = 0;

function snapshotOf(nodes: FlowNode[], edges: FlowEdge[]): GraphSnapshot {
    // Nodes/edges are treated immutably everywhere, so a shallow copy of the arrays suffices.
    return { nodes: nodes.map((n) => ({ ...n, selected: false })), edges: [...edges] };
}

/**
 * Copies a set of nodes (and edges between them) with fresh ids, offset by `delta`.
 * Children of copied groups keep their parent link.
 */
function cloneSubgraph(graph: GraphSnapshot, delta: { x: number; y: number }): GraphSnapshot {
    const idMap = new Map<string, string>();
    graph.nodes.forEach((n) => idMap.set(n.id, generateId()));
    const nodes = graph.nodes.map((n) => {
        const parent = n.parentNode && idMap.has(n.parentNode) ? idMap.get(n.parentNode) : undefined;
        const clone: FlowNode = {
            ...n,
            id: idMap.get(n.id)!,
            position: parent ? { ...n.position } : { x: n.position.x + delta.x, y: n.position.y + delta.y },
            selected: true,
            data: stripEngineeringRuntime(n.data),
        };
        if (parent) clone.parentNode = parent;
        else delete clone.parentNode;
        return clone;
    });
    const edges = graph.edges
        .filter((e) => idMap.has(e.source) && idMap.has(e.target))
        .map((e) => {
            const source = idMap.get(e.source)!;
            const target = idMap.get(e.target)!;
            return { ...e, id: generateEdgeId(source, target, e.sourceHandle ?? '', e.targetHandle ?? ''), source, target };
        });
    return { nodes, edges };
}

/** Edge class from the health of its source node (warning / failure propagation). */
function decorateEdges(nodes: FlowNode[], edges: FlowEdge[]): FlowEdge[] {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    return edges.map((e) => {
        const src = byId.get(e.source);
        let tone: string = 'idle';
        if (src?.data.type === 'engineering') {
            const d = src.data as EngineeringNodeData;
            const schema = getSchema(d.schemaId);
            const check = schema ? evaluateCheck(schema, d as unknown as Record<string, unknown>, d.outputs)?.state ?? null : null;
            tone = edgeTone({ status: d.executionStatus, errors: d.executionErrors, warnings: d.executionWarnings, check });
        }
        const className = `flow-edge tone-${tone}`;
        if (e.className === className && !e.style && !e.animated) return e;
        const { style: _s, markerEnd: _m, ...rest } = e;
        return { ...rest, className, animated: false } as FlowEdge;
    });
}

/** Re-attaches legacy calculator schemas stripped by the file format. */
function hydrateLoadedNodes(nodes: FlowNode[]): FlowNode[] {
    return nodes.map((n) => {
        if (n.data?.type === 'calculator' && !(n.data as CalculatorNodeData).schema) {
            const schema = getCalculatorById((n.data as CalculatorNodeData).schemaId);
            if (schema) return { ...n, data: { ...n.data, schema } as CalculatorNodeData };
        }
        return n;
    });
}

/** Hydrate calculator schemas + run saved-graph migrations (see flow/core/graphMigrations). */
function prepareLoadedGraph(nodes: FlowNode[], edges: FlowEdge[]): { nodes: FlowNode[]; edges: FlowEdge[]; notes: string[] } {
    const migrated = migrateFlowGraph(hydrateLoadedNodes(nodes), edges, NODE_REGISTRY);
    return { nodes: migrated.nodes, edges: migrated.edges, notes: migrated.notes };
}

const DEFAULT_TEMPLATE =FLOW_STARTER_TEMPLATES.find((t) => t.id === 'starter-gear-bearing-life') ?? FLOW_STARTER_TEMPLATES[0];

// ============================================
// Store Implementation
// ============================================

export const useFlowStore = create<FlowState & FlowActions>()(
    persist(
        (set, get) => ({
            nodes: (DEFAULT_TEMPLATE?.nodes || []).map(n => ({ ...n })),
            edges: (DEFAULT_TEMPLATE?.edges || []).map(e => ({ ...e })),
            selectedNodeId: null,
            isConnecting: false,
            lastExecution: null,
            autoRun: true,
            history: createHistory<GraphSnapshot>(60),
            clipboard: null,
            notice: null,
            connecting: null,
            computeTick: 0,
            flowName: DEFAULT_TEMPLATE?.title ?? 'Untitled flow',

            // ─────────────────────────────────────
            // Node Operations
            // ─────────────────────────────────────

            addCalculatorNode: (schemaId: string, position = { x: 100, y: 100 }) => {
                const schema = getCalculatorById(schemaId);
                if (!schema) {
                    return '';
                }

                const id = generateId();

                // Initialize with default values
                const inputs: Record<string, number> = {};
                schema.inputs.forEach(input => {
                    inputs[input.key] = input.default;
                });

                const newNode: FlowNode = {
                    id,
                    type: 'calculator',
                    position,
                    data: {
                        type: 'calculator',
                        schemaId,
                        schema,
                        inputs,
                        outputs: {},
                    },
                };

                set(state => ({
                    nodes: [...state.nodes, newNode],
                }));

                return id;
            },

            addVisualizerNode: (vizType: VisualizerNodeData['vizType'], position = { x: 100, y: 100 }) => {
                const id = generateId();

                const newNode: FlowNode = {
                    id,
                    type: 'visualizer',
                    position,
                    data: {
                        type: 'visualizer',
                        vizType,
                        inputs: {},
                        title: vizType.charAt(0).toUpperCase() + vizType.slice(1) + ' Visualizer',
                    },
                };

                set(state => ({
                    nodes: [...state.nodes, newNode],
                }));

                return id;
            },

            addMediaNode: (mediaType: MediaNodeData['mediaType'], url: string, position = { x: 100, y: 100 }, filePath?: string) => {
                const id = generateId();

                const newNode: FlowNode = {
                    id,
                    type: 'media',
                    position,
                    data: {
                        type: 'media',
                        mediaType,
                        url,
                        filePath,
                        title: filePath ? filePath.split(/[\\/]/).pop() : undefined, // Auto-title from filename
                    },
                };

                set(state => ({
                    nodes: [...state.nodes, newNode],
                }));

                return id;
            },

            addNoteNode: (content: string, position = { x: 100, y: 100 }) => {
                const id = generateId();

                const newNode: FlowNode = {
                    id,
                    type: 'note',
                    position,
                    data: {
                        type: 'note',
                        content,
                        color: '#1a2332',
                    },
                };

                set(state => ({
                    nodes: [...state.nodes, newNode],
                }));

                return id;
            },

            addNotebookNode: (content = '', position = { x: 100, y: 100 }) => {
                const id = generateId();

                const newNode: FlowNode = {
                    id,
                    type: 'notebook',
                    position,
                    data: {
                        type: 'notebook',
                        content,
                        title: 'Untitled Note',
                        color: '#fdfbf7', // Default paper color
                    },
                };

                set(state => ({
                    nodes: [...state.nodes, newNode],
                }));

                return id;
            },

            addNestingNode: (position = { x: 100, y: 100 }) => {
                const id = generateId();

                const newNode: FlowNode = {
                    id,
                    type: 'nesting',
                    position,
                    data: {
                        type: 'nesting',
                        title: 'Cutting Optimizer',
                    },
                };

                set(state => ({
                    nodes: [...state.nodes, newNode],
                }));

                return id;
            },

            addStandardCalculatorNode: (position = { x: 100, y: 100 }) => {
                const id = generateId();

                const newNode: FlowNode = {
                    id,
                    type: 'standard-calculator',
                    position,
                    data: {
                        type: 'standard-calculator',
                        expression: '',
                        result: '0',
                        outputs: {},
                    },
                };

                set(state => ({
                    nodes: [...state.nodes, newNode],
                }));

                return id;
            },

            removeNode: (id: string) => {
                get().snapshot();
                set(state => ({
                    nodes: state.nodes.filter(n => n.id !== id),
                    edges: state.edges.filter(e => e.source !== id && e.target !== id),
                    selectedNodeId: state.selectedNodeId === id ? null : state.selectedNodeId,
                }));
            },

            updateNodeData: (id: string, data: Partial<FlowNodeData>) => {
                // Coalesce typing into one undo step per 800 ms burst.
                const now = Date.now();
                if (now - lastDataSnapshotAt > 800) get().snapshot();
                lastDataSnapshotAt = now;
                set(state => ({
                    nodes: state.nodes.map(node =>
                        node.id === id
                            ? { ...node, data: { ...node.data, ...data } as FlowNodeData }
                            : node
                    ),
                }));
                if (get().autoRun) {
                    if (autoRunTimer) clearTimeout(autoRunTimer);
                    autoRunTimer = setTimeout(() => {
                        get().executeGraph();
                    }, 60);
                }
            },

            updateNodePosition: (id: string, position: { x: number; y: number }) => {
                set(state => ({
                    nodes: state.nodes.map(node =>
                        node.id === id ? { ...node, position } : node
                    ),
                }));
            },

            setSelectedNode: (id: string | null) => {
                set({ selectedNodeId: id });
            },

            duplicateNode: (id: string) => {
                const node = get().nodes.find(n => n.id === id);
                if (!node) return null;
                get().snapshot();
                const newId = generateId();
                const newNode: FlowNode = {
                    ...node,
                    id: newId,
                    position: { x: node.position.x + 40, y: node.position.y + 40 },
                    selected: true,
                };
                set(state => ({
                    nodes: [...state.nodes.map(n => ({ ...n, selected: false })), newNode],
                    selectedNodeId: newId,
                }));
                if (get().autoRun) {
                    setTimeout(() => get().executeGraph(), 20);
                }
                return newId;
            },

            addEngineeringNode: (schemaId: string, position = { x: 400, y: 100 }) => {
                const id = generateId();
                const schema = getSchema(schemaId);
                const seeded: Record<string, unknown> = {};
                schema?.inputs.forEach((input) => {
                    if (input.defaultValue !== undefined) {
                        seeded[input.id] = input.defaultValue;
                    }
                });
                get().snapshot();
                const newNode: FlowNode = {
                    id,
                    type: 'engineering',
                    position,
                    data: {
                        type: 'engineering',
                        schemaId,
                        nodeVersion: schema?.version,
                        executionStatus: 'idle',
                        ...seeded,
                    } as EngineeringNodeData,
                };
                set(state => ({
                    nodes: [...state.nodes, newNode]
                }));
                return id;
            },

            executeGraph: () => {
                const { nodes, edges } = get();
                if (!sessionEngine) {
                    sessionEngine = new FlowEngine(nodes, edges, NODE_REGISTRY);
                } else {
                    sessionEngine.setGraph(nodes, edges);
                }
                const result = sessionEngine.execute({ full: false });
                const errorCount = Array.from(result.errors.values()).reduce((n, list) => n + list.length, 0);
                const warningCount = Array.from(result.warnings.values()).reduce((n, list) => n + list.length, 0);
                const summary: FlowExecutionSummary = {
                    success: result.success,
                    executionTimeMs: result.executionTimeMs,
                    errorCount,
                    warningCount,
                    ranAt: Date.now(),
                };

                set(state => {
                    const nodes = state.nodes.map((node) => {
                        if (node.data.type !== 'engineering') return node;
                        return {
                            ...node,
                            data: {
                                ...node.data,
                                outputs: result.nodeResults.get(node.id) ?? {},
                                executionStatus: result.nodeStatus.get(node.id) ?? 'idle',
                                executionErrors: result.errors.get(node.id) ?? [],
                                executionWarnings: result.warnings.get(node.id) ?? [],
                                // Per-node validate+compute time; undefined when served from cache.
                                executionTimeMs: result.nodeTimeMs.get(node.id),
                            } as EngineeringNodeData,
                        };
                    });
                    return {
                        lastExecution: summary,
                        computeTick: state.computeTick + 1,
                        nodes,
                        edges: decorateEdges(nodes, state.edges),
                    };
                });
                const graphErrors = result.errors.get('GRAPH');
                if (graphErrors?.length) get().notify('error', graphErrors[0]);

                return summary;
            },

            // ─────────────────────────────────────
            // Edge Operations
            // ─────────────────────────────────────

            validateConnection: (connection: Connection) => {
                const { source, target, sourceHandle, targetHandle } = connection;

                if (source === target) {
                    return { valid: false, error: 'Cannot connect a node to itself' };
                }

                const { nodes, edges } = get();
                const sourceNode = nodes.find(n => n.id === source);
                const targetNode = nodes.find(n => n.id === target);

                if (!sourceNode || !targetNode) {
                    return { valid: false, error: 'Node not found' };
                }

                const existingEdge = edges.find(e =>
                    e.target === target && e.targetHandle === targetHandle
                );
                if (existingEdge) {
                    return { valid: false, error: 'Input already connected' };
                }

                if (get().detectCycle(connection)) {
                    return { valid: false, error: 'Connection would create a circular dependency' };
                }

                const sourceType = sourceNode.data.type;
                const targetType = targetNode.data.type;

                if (sourceType === 'engineering' && targetType === 'engineering') {
                    const srcSchema = getSchema((sourceNode.data as EngineeringNodeData).schemaId);
                    const tgtSchema = getSchema((targetNode.data as EngineeringNodeData).schemaId);
                    const srcPort = findPort(srcSchema, sourceHandle, 'output');
                    const tgtPort = findPort(tgtSchema, targetHandle, 'input');
                    if (!srcPort || !tgtPort) {
                        return { valid: false, error: 'Unknown engineering port' };
                    }
                    if (!arePortsCompatible(srcPort.type, tgtPort.type)) {
                        const verdict = explainPortConnection(srcPort, tgtPort);
                        return { valid: false, error: verdict.reason, converter: verdict.converter };
                    }
                    return { valid: true };
                }

                if (sourceType === 'engineering' && (targetType === 'visualizer' || targetType === 'export' as string)) {
                    return { valid: true };
                }

                if (sourceType === 'calculator' || sourceType === 'standard-calculator') {
                    if (targetType !== 'calculator' && targetType !== 'visualizer' && targetType !== 'engineering') {
                        return { valid: false, error: 'Target must be a calculator, visualizer, or engineering node' };
                    }
                    return { valid: true };
                }

                return { valid: false, error: 'Unsupported connection' };
            },

            addEdge: (connection: Connection) => {
                const validation = get().validateConnection(connection);
                if (!validation.valid) {
                    get().notify('warn', validation.error ?? 'Connection refused.');
                    return false;
                }

                const { source, target, sourceHandle, targetHandle } = connection;
                if (!source || !target || !sourceHandle || !targetHandle) return false;
                get().snapshot();

                const newEdge: FlowEdge = {
                    id: generateEdgeId(source, target, sourceHandle, targetHandle),
                    source,
                    target,
                    sourceHandle,
                    targetHandle,
                    className: 'flow-edge tone-idle',
                };

                set(state => ({
                    edges: [...state.edges, newEdge],
                }));

                // Trigger data propagation
                get().propagateData(source);
                if (get().autoRun) {
                    setTimeout(() => get().executeGraph(), 20);
                }

                return true;
            },

            removeEdge: (id: string) => {
                get().snapshot();
                set(state => ({
                    edges: state.edges.filter(e => e.id !== id),
                }));
                if (get().autoRun) {
                    setTimeout(() => get().executeGraph(), 20);
                }
            },

            // ─────────────────────────────────────
            // ReactFlow Handlers
            // ─────────────────────────────────────

            onNodesChange: (changes: NodeChange[]) => {
                const removing = changes.some((c) => c.type === 'remove');
                const dragging = changes.some((c) => c.type === 'position' && c.dragging);
                if (removing || (dragging && !dragSnapshotTaken)) get().snapshot();
                dragSnapshotTaken = dragging ? true : changes.some((c) => c.type === 'position') ? false : dragSnapshotTaken;
                if (removing) {
                    const removed = new Set(changes.filter((c) => c.type === 'remove').map((c) => (c as { id: string }).id));
                    set(state => ({ edges: state.edges.filter((e) => !removed.has(e.source) && !removed.has(e.target)) }));
                    if (get().autoRun) setTimeout(() => get().executeGraph(), 20);
                }
                set(state => ({
                    nodes: applyNodeChanges(changes, state.nodes) as FlowNode[],
                }));
            },

            onEdgesChange: (changes: EdgeChange[]) => {
                const removing = changes.some((c) => c.type === 'remove');
                if (removing) get().snapshot();
                set(state => ({
                    edges: applyEdgeChanges(changes, state.edges) as FlowEdge[],
                }));
                if (removing && get().autoRun) setTimeout(() => get().executeGraph(), 20);
            },

            onConnect: (connection: Connection) => {
                get().addEdge(connection);
            },

            // ─────────────────────────────────────
            // Data Propagation
            // ─────────────────────────────────────

            propagateData: (sourceNodeId: string, freshOutputs?: Record<string, number>) => {
                const { nodes, edges } = get();
                const sourceNode = nodes.find(n => n.id === sourceNodeId);

                if (!sourceNode) return;

                // Allow both schema-based calculators and standard calculator
                if (sourceNode.data.type !== 'calculator' && sourceNode.data.type !== 'standard-calculator') return;

                const sourceData = sourceNode.data as (CalculatorNodeData | StandardCalculatorNodeData);
                // Use fresh outputs if provided, otherwise fall back to state
                const outputs = freshOutputs || sourceData.outputs || {};

                // Find all edges from this source
                const outgoingEdges = edges.filter(e => e.source === sourceNodeId);

                outgoingEdges.forEach(edge => {
                    const targetNode = nodes.find(n => n.id === edge.target);
                    if (!targetNode) return;

                    const sourceHandle = edge.sourceHandle as string;
                    const targetHandle = edge.targetHandle as string;

                    // Get output value from source
                    let outputValue: number | undefined;

                    if (sourceHandle === 'output') {
                        // For generic 'output', take the first available output
                        // But for Variables, we expect specific handles (e.g. 'var-x')
                        const outputKeys = Object.keys(outputs);
                        if (outputKeys.length > 0) {
                            outputValue = outputs[outputKeys[0]];
                        }
                    } else {
                        // Handle usually matches the output key
                        outputValue = outputs[sourceHandle];
                    }

                    if (outputValue === undefined) return;

                    // Handle Target: Calculator
                    if (targetNode.data.type === 'calculator') {
                        const targetData = targetNode.data as CalculatorNodeData;
                        let inputKey: string;

                        if (targetHandle === 'input') {
                            inputKey = targetData.schema.inputs[0]?.key || '';
                        } else {
                            inputKey = targetHandle;
                        }

                        if (inputKey) {
                            get().updateCalculatorInputs(edge.target, {
                                ...targetData.inputs,
                                [inputKey]: outputValue,
                            });
                        }
                    }

                    // Handle Target: Visualizer
                    else if (targetNode.data.type === 'visualizer') {
                        const targetData = targetNode.data as VisualizerNodeData;
                        get().updateVisualizerInputs(edge.target, {
                            ...targetData.inputs,
                            [targetHandle]: outputValue,
                        });
                    }
                });
            },

            updateCalculatorInputs: (nodeId: string, inputs: Record<string, number>) => {
                set(state => ({
                    nodes: state.nodes.map(node => {
                        if (node.id !== nodeId || node.data.type !== 'calculator') return node;
                        return {
                            ...node,
                            data: {
                                ...node.data,
                                inputs,
                            } as CalculatorNodeData,
                        };
                    }),
                }));
            },

            updateCalculatorFormula: (nodeId: string, key: string, formula: string | null) => {
                set(state => ({
                    nodes: state.nodes.map(node => {
                        if (node.id !== nodeId || node.data.type !== 'calculator') return node;

                        const currentFormulas = (node.data as CalculatorNodeData).inputFormulas || {};
                        const nextFormulas = { ...currentFormulas };

                        if (formula === null) {
                            delete nextFormulas[key];
                        } else {
                            nextFormulas[key] = formula;
                        }

                        return {
                            ...node,
                            data: {
                                ...node.data,
                                inputFormulas: nextFormulas,
                            } as CalculatorNodeData,
                        };
                    }),
                }));
            },

            updateCalculatorOutputs: (nodeId: string, outputs: Record<string, number>) => {
                set(state => ({
                    nodes: state.nodes.map(node => {
                        if (node.id !== nodeId || (node.data.type !== 'calculator' && node.data.type !== 'standard-calculator')) return node;
                        return {
                            ...node,
                            data: {
                                ...node.data,
                                outputs,
                            } as (CalculatorNodeData | StandardCalculatorNodeData),
                        };
                    }),
                }));

                // Propagate to downstream nodes WITH the fresh outputs
                get().propagateData(nodeId, outputs);
            },

            updateVisualizerInputs: (nodeId: string, inputs: Record<string, any>) => {
                set(state => ({
                    nodes: state.nodes.map(node => {
                        if (node.id !== nodeId || node.data.type !== 'visualizer') return node;
                        return {
                            ...node,
                            data: {
                                ...node.data,
                                inputs,
                            } as VisualizerNodeData,
                        };
                    }),
                }));
            },

            // ─────────────────────────────────────
            // Project Operations
            // ─────────────────────────────────────

            clearFlow: () => {
                get().snapshot();
                set({ nodes: [], edges: [], selectedNodeId: null, lastExecution: null });
            },

            loadFlow: (nodes: FlowNode[], edges: FlowEdge[]) => {
                get().snapshot();
                const prepared = prepareLoadedGraph(nodes, edges);
                set({ nodes: prepared.nodes, edges: prepared.edges, selectedNodeId: null });
                if (prepared.notes.length) get().notify('info', prepared.notes.join(' '));
                if (get().autoRun) {
                    setTimeout(() => get().executeGraph(), 20);
                }
            },

            toggleAutoRun: () => {
                set(state => {
                    const next = !state.autoRun;
                    if (next) {
                        setTimeout(() => get().executeGraph(), 10);
                    }
                    return { autoRun: next };
                });
            },

            loadTemplate: (templateId: string) => {
                const template = getTemplateById(templateId);
                if (!template) return;
                get().snapshot();
                set({
                    flowName: template.title,
                    nodes: template.nodes.map(n => ({ ...n })),
                    edges: template.edges.map(e => ({ ...e })),
                    selectedNodeId: null,
                });
                get().executeGraph();
            },

            exportProjectJson: () => {
                return JSON.stringify(get().toGraphFile(), null, 2);
            },

            importProjectJson: (jsonStr: string) => {
                const parsed = parseGraph(jsonStr);
                if (!parsed.ok) {
                    get().notify('error', parsed.error);
                    return false;
                }
                get().loadGraphFile(parsed.file);
                return true;
            },

            // ─────────────────────────────────────
            // Utilities
            // ─────────────────────────────────────

            getTopologicalOrder: () => {
                const { nodes, edges } = get();
                const visited = new Set<string>();
                const result: string[] = [];

                const visit = (nodeId: string) => {
                    if (visited.has(nodeId)) return;
                    visited.add(nodeId);

                    // Visit all nodes that this node depends on
                    edges
                        .filter(e => e.target === nodeId)
                        .forEach(e => visit(e.source));

                    result.push(nodeId);
                };

                nodes.forEach(node => visit(node.id));
                return result;
            },

            detectCycle: (newEdge: Connection) => {
                const { nodes, edges } = get();
                const { source, target } = newEdge;
                if (!source || !target) return false;

                // DFS to detect if target can reach source
                const visited = new Set<string>();
                const stack = [target];

                while (stack.length > 0) {
                    const current = stack.pop()!;

                    if (current === source) {
                        return true; // Cycle detected!
                    }

                    if (visited.has(current)) continue;
                    visited.add(current);

                    // Add all nodes that current node connects to
                    edges
                        .filter(e => e.source === current)
                        .forEach(e => stack.push(e.target));
                }

                return false;
            },

            // ─────────────────────────────────────
            // Workbench
            // ─────────────────────────────────────

            snapshot: () => {
                const { nodes, edges, history } = get();
                set({ history: pushHistory(history, snapshotOf(nodes, edges)) });
            },

            undo: () => {
                const { nodes, edges, history } = get();
                const res = undoHistory(history, snapshotOf(nodes, edges));
                if (!res) {
                    get().notify('info', 'Nothing to undo.');
                    return;
                }
                set({ history: res.history, nodes: res.state.nodes, edges: res.state.edges, selectedNodeId: null });
                setTimeout(() => get().executeGraph(), 10);
            },

            redo: () => {
                const { nodes, edges, history } = get();
                const res = redoHistory(history, snapshotOf(nodes, edges));
                if (!res) {
                    get().notify('info', 'Nothing to redo.');
                    return;
                }
                set({ history: res.history, nodes: res.state.nodes, edges: res.state.edges, selectedNodeId: null });
                setTimeout(() => get().executeGraph(), 10);
            },

            copySelection: () => {
                const { nodes, edges } = get();
                const selected = nodes.filter((n) => n.selected);
                if (!selected.length) return 0;
                const ids = new Set(selected.map((n) => n.id));
                // Include children of selected groups.
                nodes.forEach((n) => { if (n.parentNode && ids.has(n.parentNode)) ids.add(n.id); });
                const picked = nodes.filter((n) => ids.has(n.id));
                set({
                    clipboard: {
                        nodes: picked.map((n) => ({ ...n, data: stripEngineeringRuntime(n.data) })),
                        edges: edges.filter((e) => ids.has(e.source) && ids.has(e.target)),
                    },
                });
                return picked.length;
            },

            pasteClipboard: (at) => {
                const clip = get().clipboard;
                if (!clip || !clip.nodes.length) return 0;
                const roots = clip.nodes.filter((n) => !n.parentNode);
                const minX = Math.min(...roots.map((n) => n.position.x));
                const minY = Math.min(...roots.map((n) => n.position.y));
                const delta = at ? { x: at.x - minX, y: at.y - minY } : { x: 40, y: 40 };
                get().insertSubgraph(clip, { x: minX + delta.x, y: minY + delta.y });
                // Next paste cascades instead of stacking exactly.
                if (!at) set({ clipboard: { nodes: clip.nodes.map((n) => (n.parentNode ? n : { ...n, position: { x: n.position.x + 40, y: n.position.y + 40 } })), edges: clip.edges } });
                return clip.nodes.length;
            },

            insertSubgraph: (graph, at) => {
                const roots = graph.nodes.filter((n) => !n.parentNode || !graph.nodes.some((p) => p.id === n.parentNode));
                const minX = Math.min(...roots.map((n) => n.position.x));
                const minY = Math.min(...roots.map((n) => n.position.y));
                const cloned = cloneSubgraph(graph, { x: at.x - minX, y: at.y - minY });
                get().snapshot();
                set((state) => ({
                    // Groups must precede their children in the array (React Flow requirement).
                    nodes: [...state.nodes.map((n) => ({ ...n, selected: false })), ...cloned.nodes.filter((n) => n.type === 'group'), ...cloned.nodes.filter((n) => n.type !== 'group')],
                    edges: [...state.edges, ...cloned.edges],
                }));
                if (get().autoRun) setTimeout(() => get().executeGraph(), 20);
                return cloned.nodes.map((n) => n.id);
            },

            duplicateSelection: () => {
                const n = get().copySelection();
                if (n) get().pasteClipboard();
                return n;
            },

            deleteSelection: () => {
                const { nodes } = get();
                const ids = new Set(nodes.filter((n) => n.selected).map((n) => n.id));
                const edgeSel = get().edges.filter((e) => e.selected).map((e) => e.id);
                if (!ids.size && !edgeSel.length) return 0;
                nodes.forEach((n) => { if (n.parentNode && ids.has(n.parentNode)) ids.add(n.id); });
                get().snapshot();
                set((state) => ({
                    nodes: state.nodes.filter((n) => !ids.has(n.id)),
                    edges: state.edges.filter((e) => !ids.has(e.source) && !ids.has(e.target) && !edgeSel.includes(e.id)),
                    selectedNodeId: state.selectedNodeId && ids.has(state.selectedNodeId) ? null : state.selectedNodeId,
                }));
                if (get().autoRun) setTimeout(() => get().executeGraph(), 20);
                return ids.size + edgeSel.length;
            },

            selectAll: () => {
                set((state) => ({ nodes: state.nodes.map((n) => ({ ...n, selected: !n.hidden })) }));
            },

            applyPositions: (positions) => {
                if (!Object.keys(positions).length) return;
                get().snapshot();
                set((state) => ({
                    nodes: state.nodes.map((n) => (positions[n.id] ? { ...n, position: positions[n.id] } : n)),
                }));
            },

            notify: (kind, text) => {
                noticeSeq += 1;
                set({ notice: { id: noticeSeq, kind, text } });
            },

            clearNotice: () => set({ notice: null }),

            setConnecting: (c) => set({ connecting: c }),

            loadGraphFile: (file) => {
                get().snapshot();
                const prepared = prepareLoadedGraph(file.nodes as unknown as FlowNode[], file.edges as FlowEdge[]);
                const nodes = prepared.nodes;
                // Parents first (React Flow requirement for sub-flows).
                const ordered = [...nodes.filter((n) => n.type === 'group'), ...nodes.filter((n) => n.type !== 'group')];
                set({ nodes: ordered, edges: prepared.edges, selectedNodeId: null, flowName: file.name });
                if (prepared.notes.length) get().notify('info', prepared.notes.join(' '));
                setTimeout(() => get().executeGraph(), 10);
            },

            toGraphFile: () => {
                const { nodes, edges, flowName } = get();
                return serializeGraph(nodes as unknown as Parameters<typeof serializeGraph>[0], edges, flowName);
            },

            setFlowName: (name) => set({ flowName: name.slice(0, 120) || 'Untitled flow' }),

            addWhatIfNode: (position, preset) => {
                const id = generateId();
                get().snapshot();
                const node: FlowNode = {
                    id,
                    type: 'whatif',
                    position,
                    data: { type: 'whatif', steps: 21, ...preset } as WhatIfNodeData,
                };
                set((state) => ({ nodes: [...state.nodes, node] }));
                return id;
            },

            groupSelection: (title = 'Group') => {
                const { nodes } = get();
                const sel = nodes.filter((n) => n.selected && !n.parentNode && n.type !== 'group');
                if (sel.length < 2) {
                    get().notify('info', 'Select at least two nodes to group.');
                    return null;
                }
                const pad = 30;
                const head = 36;
                const w = (n: FlowNode) => n.width ?? 280;
                const h = (n: FlowNode) => n.height ?? 160;
                const minX = Math.min(...sel.map((n) => n.position.x)) - pad;
                const minY = Math.min(...sel.map((n) => n.position.y)) - pad - head;
                const maxX = Math.max(...sel.map((n) => n.position.x + w(n))) + pad;
                const maxY = Math.max(...sel.map((n) => n.position.y + h(n))) + pad;
                const id = generateId();
                const size = { width: Math.round(maxX - minX), height: Math.round(maxY - minY) };
                const group: FlowNode = {
                    id,
                    type: 'group',
                    position: { x: Math.round(minX), y: Math.round(minY) },
                    style: { ...size },
                    data: { type: 'group', title, expandedSize: size } as GroupNodeData,
                    selected: false,
                };
                const ids = new Set(sel.map((n) => n.id));
                get().snapshot();
                set((state) => ({
                    nodes: [
                        group,
                        ...state.nodes.map((n) =>
                            ids.has(n.id)
                                ? { ...n, parentNode: id, selected: false, position: { x: n.position.x - minX, y: n.position.y - minY } }
                                : n,
                        ),
                    ],
                }));
                return id;
            },

            ungroup: (groupId) => {
                const g = get().nodes.find((n) => n.id === groupId);
                if (!g) return;
                get().snapshot();
                set((state) => ({
                    nodes: state.nodes
                        .filter((n) => n.id !== groupId)
                        .map((n) => {
                            if (n.parentNode !== groupId) return n;
                            const { parentNode: _p, ...rest } = n;
                            return { ...rest, hidden: false, position: { x: n.position.x + g.position.x, y: n.position.y + g.position.y } } as FlowNode;
                        }),
                }));
            },

            toggleGroupCollapsed: (groupId) => {
                const g = get().nodes.find((n) => n.id === groupId);
                if (!g || g.data.type !== 'group') return;
                const data = g.data as GroupNodeData;
                const collapsed = !data.collapsed;
                const expanded = data.expandedSize ?? { width: (g.style?.width as number) ?? 400, height: (g.style?.height as number) ?? 300 };
                set((state) => ({
                    nodes: state.nodes.map((n) => {
                        if (n.id === groupId) {
                            return {
                                ...n,
                                style: collapsed ? { width: 300, height: 96 } : { ...expanded },
                                data: { ...data, collapsed, expandedSize: expanded },
                            };
                        }
                        if (n.parentNode === groupId) return { ...n, hidden: collapsed };
                        return n;
                    }),
                }));
            },
        }),
        {
            name: 'alucalc-flow-state',
            partialize: (state) => ({
                nodes: state.nodes.map((n) => ({
                    ...n,
                    data: stripEngineeringRuntime(n.data),
                })),
                edges: state.edges,
                flowName: state.flowName,
            }),
            // Persisted graphs drop runtime outputs — recompute once rehydrated so the
            // canvas never shows stale "—" values on load.
            onRehydrateStorage: () => (state) => {
                if (!state || typeof window === 'undefined') return;
                const prepared = migrateFlowGraph(state.nodes, state.edges, NODE_REGISTRY);
                setTimeout(() => {
                    if (prepared.notes.length) {
                        useFlowStore.setState({ nodes: prepared.nodes, edges: prepared.edges });
                        state.notify('info', prepared.notes.join(' '));
                    }
                    state.executeGraph();
                }, 30);
            },
            // OPTIMIZATION: Debounce persistence to prevent high-frequency localStorage writes during drags
            storage: {
                getItem: (name) => {
                    if (typeof window === 'undefined') return null;
                    try {
                        const str = localStorage.getItem(name);
                        return str ? JSON.parse(str) : null;
                    } catch {
                        return null;
                    }
                },
                setItem: (name, value) => {
                    if (typeof window === 'undefined') return;
                    try {
                        if ((window as any)._flowPersistTimeout) clearTimeout((window as any)._flowPersistTimeout);
                        (window as any)._flowPersistTimeout = setTimeout(() => {
                            localStorage.setItem(name, JSON.stringify(value));
                        }, 1000); // 1-second debounce for heavy state
                    } catch {}
                },
                removeItem: (name) => {
                    if (typeof window !== 'undefined') {
                        try {
                            localStorage.removeItem(name);
                        } catch {}
                    }
                },
            },
        }
    )
);

// ============================================
// Selectors
// ============================================

export const selectNodes = (state: FlowState) => state.nodes;
export const selectEdges = (state: FlowState) => state.edges;
export const selectSelectedNode = (state: FlowState) =>
    state.nodes.find(n => n.id === state.selectedNodeId) || null;
export const selectCalculatorNodes = (state: FlowState) =>
    state.nodes.filter(n => n.data.type === 'calculator');

export const selectNestingNodes = (state: FlowState) =>
    state.nodes.filter(n => n.data.type === 'nesting');
