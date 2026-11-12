'use client';

import React, { useCallback } from 'react';
import ReactFlow, {
    Background,
    Controls,
    MiniMap,
    ReactFlowProvider,
    Panel
} from 'reactflow';
import 'reactflow/dist/style.css';

import { useCanvasStore } from '@/store/canvas-store';
import ProfileNode from '../nodes/mech/ProfileNode';
import CostNode from '../nodes/finance/CostNode';
import CoPilotNode from '../nodes/ai/CoPilotNode';

// Grid Styling
const gridSize = 20;
const proOptions = { hideAttribution: true };

if (typeof window !== 'undefined') {
    const originalWarn = console.warn;
    console.warn = (...args: any[]) => {
        if (typeof args[0] === 'string' && args[0].includes('nodeTypes or edgeTypes')) {
            return;
        }
        originalWarn.apply(console, args);
    };
}

// Node Types Registry
const nodeTypes = {
    profileNode: ProfileNode,
    costNode: CostNode,
    aiNode: CoPilotNode
};
const edgeTypes = {};

import RibbonBar from '@/components/ui/RibbonBar';
import Dock from '@/components/ui/Dock';

function Board() {
    const { nodes, edges, onNodesChange, onEdgesChange, onConnect } = useCanvasStore();

    return (
        <div style={{ width: '100vw', height: '100vh', background: 'var(--bg-3)', position: 'relative' }}>
            {/* Layer 3: Floating UI */}
            <RibbonBar />
            <Dock />

            <ReactFlow
                nodes={nodes}
                edges={edges}
                onNodesChange={onNodesChange}
                onEdgesChange={onEdgesChange}
                onConnect={onConnect}
                nodeTypes={nodeTypes}
                edgeTypes={edgeTypes}
                onError={(code, message) => {
                    if (code === '002') return;
                    console.warn(`[React Flow]: ${message}`);
                }}
                proOptions={proOptions}
                fitView
                className="engineering-grid"
            >
                {/* Layer 0: Technical Grid */}
                <Background color="#333" gap={gridSize} size={1} />

                <Controls className="bg-[var(--line-strong)] border-none fill-white text-white" />
                <MiniMap
                    nodeColor="#00e5ff"
                    maskColor="rgba(30, 30, 30, 0.7)"
                    className="bg-[var(--bg-3)] border border-[var(--line)]"
                />

                <Panel position="top-right" className="bg-[var(--bg-3)] p-2 rounded border border-[var(--line)] text-xs text-gray-400 font-mono">
                    ALUCALC WORKBENCH AI v1.0 • SYSTEM ACTIVE
                </Panel>
            </ReactFlow>
        </div>
    );
}

export default function InfiniteBoard() {
    return (
        <ReactFlowProvider>
            <Board />
        </ReactFlowProvider>
    );
}
